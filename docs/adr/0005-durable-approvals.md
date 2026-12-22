# ADR 0005：审批快照持久化、修改参数与幂等恢复

- **状态**：Accepted
- **日期**：2026-12-22
- **关联变更**：`add-durable-approvals`（S5）

## 背景

S4 的审批恢复依赖 `TicketAgent` 进程内的暂停闭包 Map：进程重启后 pending approval 无法继续执行；审批只能批准/拒绝，不能修改参数；动作执行缺少显式幂等键，崩溃后的重复执行只靠工具的自然状态判断。S5 需要暂停状态落盘、支持批准/修改/拒绝、重启恢复、并证明重复执行不产生重复副作用。

## 决策

1. **快照存储**：新增 `PausedRunSnapshot`（`schemaVersion:1`、`runId`、`ticketId`、`approvalId`、`tool`、`args`、`diagnosis`、`trace`、`pausedAt`）与 `PausedRunStore` 端口；`JsonPausedRunStore` 写 `.data/runtime/paused-runs.json`（原子写，`{schemaVersion:1, runs:[...]}`），`InMemoryPausedRunStore` 供测试；`resetRuntimeData` 重置为空集合。
2. **从快照恢复而非内存闭包**：`TicketAgentOptions` 必须注入 `pausedRuns`；`AwaitApproval` 时先保存暂停后的 Trace，再保存快照；`resume(runId)` 读取快照/审批/工单，从 Trace 的最后一个 `state_transition` 推导当前阶段，按已存在事件跳过已完成步骤：
   - 已有终态转换（`Closed`/`Escalated`）→ 只补齐结束时间、保存 Trace、删除快照并返回（不重放动作/工单更新）；
   - 已存在该 approval 的 `approval_decision` → 不重复记录；
   - 已存在成功 `action_executed` → 不重复调用动作工具，直接继续验证；
   - 已存在 `verification.passed=true` → 不重复调用只读验证，继续关闭；
   - 快照只在终态保存成功后删除；删除前崩溃时下次恢复靠终态短路完成清理。
   - 将 `record/moveTo/invokeTool/finalize/escalate/failPlan/generate/verifyApprovedAction` 提取为 `TicketAgent` 私有 helper，`runTicket` 与 `resume` 共用，避免重复逻辑。
3. **审批修改参数**：`ApprovalRequest` 增加可选 `originalArgs`/`modified`；`ApprovalService.decide` 支持 `modifiedArgs`（仅 `approved` 允许，`rejected` 带 `modifiedArgs` 抛 `INVALID_INPUT`）；修改时保存 `args=modifiedArgs`、`originalArgs=原 args`、`modified=true`；执行、注册表审批匹配与验证以批准记录的 `args` 为准。API `DecideApprovalBodySchema` 与 CLI `--modified-args <json>` 暴露入口。
4. **幂等键与工具幂等**：`ToolExecutionContext`/`ToolResult`/Trace 增加可选 `idempotencyKey`；Agent 动作执行使用 `runId:approvalId:tool`；`install_software`/`grant_permission` 不重复追加，`unlock_account` 重复置未锁定；`escalate` 对已 escalated 且已有相同 note 不重复追加；`update_ticket` 对状态和 note 已满足不重复追加。Trace/`tool_call`/`action_executed` 记录幂等键，便于审计。
5. **测试**：快照 JSON/InMemory 往返、reset；新 `TicketAgent` 实例 + 新 JSON 存储模拟重启（批准/拒绝/修改参数）；模拟快照删除未发生后的二次恢复不重复动作与关闭；工具同 `idempotencyKey` 重复调用不重复副作用；API/CLI 修改参数批准与拒绝带 modifiedArgs 错误映射；全部旧测试保持通过。

## 后果

- 审批暂停可跨进程重启恢复，且重复恢复/终态重放不会重复执行动作或重复修改工单；审批人可在批准时修改参数，审计保留 `originalArgs` 与 `modified`。
- JSON 存储仍为单进程原子写，不提供多进程并发锁；并发审批决定仍需后续 SQLite/事务或锁机制。
- 恢复逻辑依赖快照与 Trace 的一致性：二者均经 Zod 校验，审批工具名与快照不匹配时报错不执行；若手工篡改数据需人工介入。
- 新增字段均为可选、`schemaVersion` 保持 1，无数据迁移；`reset` 现在同时重置 `paused-runs.json`。
