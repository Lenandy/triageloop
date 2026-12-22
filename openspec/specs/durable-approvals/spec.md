# durable-approvals Specification

## Purpose

将等待人工审批的 Agent 运行状态持久化到本地存储，使进程重启后仍可恢复执行，并保证重复恢复、终态重放或崩溃恢复不会重复产生副作用或重复写入终态。

## Requirements

### Requirement: 暂停运行快照持久化

系统 SHALL 在高风险动作进入 `AwaitApproval` 时持久化 `PausedRunSnapshot`（runId、ticketId、approvalId、tool、args、diagnosis、trace、pausedAt）到 `PausedRunStore`；恢复进入终态并保存 Trace 后 MUST 删除对应快照；`resetRuntimeData` MUST 重置暂停快照文件。快照 schema MUST 带 `schemaVersion: 1`。

#### Scenario: 暂停后快照落盘

- **WHEN** 工单进入 `AwaitApproval`
- **THEN** `.data/runtime/paused-runs.json` 包含该 run 的快照，审批记录与 Trace 同样落盘；新创建的 TicketAgent 实例仍可读取该快照

#### Scenario: 终态后快照清理

- **WHEN** 审批被批准或拒绝且恢复运行到达 `Closed`/`Escalated`
- **THEN** 对应暂停快照被删除，再次恢复同一 run 返回 `RUN_NOT_PAUSED`

#### Scenario: reset 清理暂停快照

- **WHEN** 执行 `reset` 或 `reset --all`
- **THEN** `paused-runs.json` 被重建为空暂停集合

### Requirement: 重启恢复与幂等终态

系统 SHALL 通过 `resume(runId)` 从持久化快照与审批记录恢复执行，不依赖原进程内存闭包。恢复时 MUST 从 Trace 推导当前阶段与已执行步骤：若已有成功 `action_executed` 则跳过重复动作，若验证已通过则跳过重复验证，若已到达终态则直接完成收尾并删除快照，不得重复执行动作或重复写入终态。

#### Scenario: 新实例跨重启恢复批准路径

- **WHEN** 实例 A 暂停在 `AwaitApproval`，审批人批准后使用共享 JSON 存储的新 TicketAgent 实例 B 调用 `resume(runId)`
- **THEN** 实例 B 执行动作、验证并关闭工单，沙箱状态正确，`action_executed` 仅 1 次，最终快照被删除

#### Scenario: 终态 Trace 已保存但快照未删除时重复恢复

- **WHEN** 第一次恢复已完成动作与验证并保存 `Closed` 终态 Trace，但快照删除被模拟为未发生
- **THEN** 第二次恢复检测到终态并直接返回 `resolved`/`Closed`，不再次执行动作，沙箱与工单不被重复修改
