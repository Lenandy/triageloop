# Proposal: add-durable-approvals

## Why

S4 的审批暂停仍依赖 TicketAgent 进程内闭包 Map，进程重启后无法恢复；审批只能批准/拒绝，不能修改参数；动作执行缺少显式幂等键，崩溃后重放依赖工具的自然幂等。S5 需要把暂停运行落盘、支持批准/修改/拒绝、新进程可恢复，并证明重复恢复/重复执行不产生重复副作用。

## What Changes

- 新增 `PausedRunSnapshot`/`PausedRunStore` 端口与 `JsonPausedRunStore`/`InMemoryPausedRunStore`：暂停时把 runId/ticketId/approvalId/tool/args/diagnosis/trace 落盘到 `.data/runtime/paused-runs.json`，终态后删除；`resetRuntimeData` 重置该文件。
- 重构 `TicketAgent`：移除进程内暂停闭包 Map；`resume(runId)` 从 `PausedRunStore` 读取快照并用新实例继续执行（从 Trace 推导当前阶段与已执行步骤），支持真实重启恢复。
- 审批修改：`ApprovalRequest` 增加可选 `originalArgs`/`modified`；`ApprovalService.decide` 支持 `modifiedArgs`（仅批准时）；执行与验证以批准记录中的 `args` 为准；API/CLI 暴露修改参数入口。
- 幂等执行：`ToolExecutionContext`/`ToolResult`/Trace 增加可选 `idempotencyKey`（`runId:approvalId:tool`）；若 Trace 已有成功 `action_executed` 则跳过重复动作；`escalate`/`update_ticket` 对重复升级/关闭具备幂等保护；工具层重复调用不重复副作用。
- 新增/更新测试：重启恢复（新 TicketAgent/JSON 存储）、修改参数批准、拒绝/批准恢复、删除快照失败后的重复恢复幂等、工具重复执行不重复副作用、API/CLI 修改参数与重启恢复。
- 更新 ADR 0005、README、OCR 报告与 S5 局部模块理解；无新增依赖。

**本 change 不做**：SSE/前端、SQLite、鉴权、完整评测 harness、真实模型网络重试、工具自然语义之外的业务规则变更。

## Capabilities

### New Capabilities

- `durable-approvals`: 暂停运行快照持久化、跨进程/重启恢复、终态幂等与快照生命周期。

### Modified Capabilities

- `guarded-resolution`: 审批支持修改参数，动作执行带幂等键并在重复恢复/重复调用时不重复副作用。

## Impact

- `contracts`：新增 `PausedRunSnapshotSchema`/文件 schema；`ApprovalRequestSchema` 增加可选 `originalArgs`/`modified`；`ToolResultSchema` 增加可选 `idempotencyKey`。
- `runs` 新增 `PausedRunStore` 端口；`approvals` 增加 `modifiedArgs` 决策；`tools` 与 `agent` 传递幂等键、支持从快照恢复；`api`/`runtime` 暴露修改参数；`infra` 新增 JSON/InMemory paused-run 存储并更新 reset。
- 现有 129 个测试保持通过并新增 S5 测试；schemaVersion 仍为 1（新增可选字段/兼容行为）。
