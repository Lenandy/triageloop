# Design: add-durable-approvals

## Context

S4 结束时 `TicketAgent` 用进程内 `pausedRuns` Map 保存恢复闭包，重启丢失；`ApprovalService` 只支持 approve/reject；动作执行没有显式幂等键。S5 目标见 `proposal.md` 与 `specs/`，无新增外部依赖。

## Goals / Non-Goals

**Goals**：暂停快照落盘与 JSON 存储；`resume` 从快照重建运行；批准修改参数；动作幂等键与终态/重复恢复幂等；API/CLI 支持修改参数；测试证明重启/重复执行安全。

**Non-Goals**：SSE/前端、SQLite、鉴权、网络重试、修改工具业务语义、完整评测。

## Decisions

### 1. 模块、端口与 schema（写码前必答）

- **模块**：`contracts` 新增 `PausedRunSnapshotSchema`/`PausedRunFileSchema`，`ApprovalRequestSchema` 增加可选 `originalArgs`/`modified`，`ToolResultSchema` 增加可选 `idempotencyKey`；`runs` 新增 `PausedRunStore` 端口；`infra` 新增 `InMemoryPausedRunStore`/`JsonPausedRunStore` 并纳入 `resetRuntimeData`；`agent` 移除内存闭包 Map 改为快照恢复；`approvals`/`api`/`runtime`/`tools` 支持参数修改与幂等键。
- **schemaVersion**：所有变更均为 `schemaVersion: 1` 下的兼容新增（可选字段/新文件），无迁移；旧 Trace/审批 JSON 仍可读。
- **依赖方向**：`agent` 只依赖 `PausedRunStore` 端口；`infra` 实现 JSON 存储；`api` 仍不 import infra；边界检查保持 0 环、核心不 import SDK/Nest。

### 2. 暂停快照与恢复

- `PausedRunSnapshot`：`{schemaVersion:1, runId, ticketId, approvalId, tool, args, diagnosis, trace, pausedAt}`；`JsonPausedRunStore` 写 `.data/runtime/paused-runs.json`（`{schemaVersion:1, runs:[...]}`，原子写，空/损坏文件明确错误），`resetRuntimeData` 重置为空集合。
- `TicketAgent` 构造参数新增必需的 `pausedRuns: PausedRunStore`；`runTicket` 在 `AwaitApproval`：
  1. 创建 pending 审批、保存 approval 与 `awaiting_approval` 工单、记录 `AwaitApproval` 与 `approval_requested`；
  2. `finalizeRun('awaiting_approval')` 得到带 `endedAt` 的 Trace；
  3. 保存 `PausedRunSnapshot`（使用暂停后的 Trace）；
  4. 返回 `awaiting_approval` + `pendingApprovalId`。
- `resume(runId)`：
  1. 从 `pausedRuns.get(runId)` 读快照，缺失 → `AgentResumeError('RUN_NOT_PAUSED')`；
  2. 读 approval：缺失 → `APPROVAL_NOT_FOUND`，pending → `APPROVAL_PENDING`；
  3. 读 ticket；用快照 Trace 构造 `ActiveRun`，从 `enum last state_transition` 推导 `currentState`（默认 `AwaitApproval`），重置 `endedAt`/`latencyMs`；
  4. **终态检查**：若 Trace 已含终态转换（`Closed`/`Escalated`），调用 `finalizeRun` 补齐结束时间/保存，删除快照并返回对应结果（不再执行任何动作）；
  5. 若尚无该 approvalId 的 `approval_decision` 事件则记录一次（包含 `args`、`modified`）；若已存在则跳过（崩溃重放不重复事件）；
  6. `rejected`：调用 `escalateRun`（工具幂等）→ `Escalated` → `finalizeRun` → 删除快照；
  7. `approved`：校验 `approval.tool === snapshot.tool`，使用 `approval.args` 作为唯一执行参数：
     - 若 Trace 无成功 `action_executed`（approvalId 匹配）：必要时从当前状态转入 `Act`，以 `idempotencyKey = runId:approvalId:tool` 调用工具，记录 `action_executed`；失败则升级；若已有则跳过动作；
     - 必要时转入 `Verify`；若 Trace 已含该 approvalId 的 `verification.passed=true` 则跳过验证，否则调用只读验证并记录 `verification`；失败则升级；
     - 调用 `update_ticket` 关闭（工具幂等，不重复追加同一 note）；必要时转入 `Closed`；`finalizeRun('resolved')`；删除快照。
- 任何一步完成前崩溃（Trace 已有部分事件、快照仍在）时，下次恢复根据 Trace 中已有事件跳过已完成步骤；快照仅在终态保存成功后删除。
- 把 `record/moveTo/invokeTool/finalize/escalate/failPlan/verifyApprovedAction/generate` 提取为 `TicketAgent` 私有 helper（接收 `ActiveRun` 上下文），`runTicket` 与 `resume` 共用，避免重复逻辑。

### 3. 参数修改与幂等键

- `ApprovalService.decide` 输入新增可选 `modifiedArgs`（`JsonObjectSchema`）：仅当 `decision==='approved'` 时允许，否则抛 `ApprovalServiceError('INVALID_INPUT', ...)`；批准且提供时保存 `args=modifiedArgs`、`originalArgs=existing.originalArgs ?? existing.args`、`modified=true`；拒绝时不允许修改。API `DecideApprovalBodySchema` 与 CLI `--modified-args <json>` 暴露该入口。
- `ToolExecutionContext`、`ToolResultSchema`、`invokeTool`/Trace 事件增加可选 `idempotencyKey`；Agent 动作调用传 `runId:approvalId:tool`；工具本身对重复调用保持幂等（`install_software` 不重复追加、`grant_permission` 不重复追加、`unlock_account` 重复置未锁定；`escalate` 对已 escalated 且已有相同 note 不重复追加；`update_ticket` 若状态与 note 已满足则不重复追加，返回不变摘要）。
- 测试：
  - `InMemory/JsonPausedRunStore` 读写、reset；
  - 新 TicketAgent 实例 + JSON stores 重启恢复批准/拒绝路径；
  - 模拟“快照删除未发生”后再恢复：终态 Trace 存在时不再执行动作，`action_executed` 仍为 1，工单/沙箱不重复修改；
  - 批准修改参数（API/agent/service）按修改后的参数执行并验证，`originalArgs`/`modified` 正确；
  - 拒绝带 modifiedArgs 报 `INVALID_INPUT`；
  - 工具重复调用同 `idempotencyKey` 两次只产生一次副作用；
  - 现有 129 测试保持通过（测试辅助构造 TicketAgent 时传 `pausedRuns`）。
- 文档：新增 `docs/adr/0005-durable-approvals.md`，更新 README 审批修改/重启恢复说明；OCR 报告/局部模块理解追加；无新依赖。

## Risks / Trade-offs

- 恢复逻辑从 Trace 推导阶段，若手工篡改 Trace/快照可能不一致 → 快照与 Trace 均 Zod 校验，审批工具名不匹配直接报错，不执行动作。
- JSON 存储仍为单进程原子写，无多进程并发锁 → 本地 MVP 适用；多进程/并发留待 SQLite 事务/锁后续切片。
- 修改后的参数在执行时由 ToolRegistry 再次做 Zod+审批匹配校验，非法修改会被拒绝并升级，不会越权执行。
- `latencyMs` 跨重启按 `now - startedAt` 计算（墙钟），与原进程内 `performance.now()` 可能略有差异；只要求非负与实际时间量级，不用于精确基准。

## Migration Plan

无数据迁移；旧 Trace/审批记录因字段可选仍兼容；reset 会创建空 `paused-runs.json`。

## Open Questions

无。
