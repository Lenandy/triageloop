# Tasks

## 1. 合约、存储与 reset

- [x] 1.1 `contracts` 新增 `PausedRunSnapshotSchema`/`PausedRunFileSchema`；`ApprovalRequestSchema` 增加可选 `originalArgs`/`modified`；`ToolResultSchema` 增加可选 `idempotencyKey`；补契约单测
- [x] 1.2 `runs/PausedRunStore` 端口 + `InMemoryPausedRunStore`/`JsonPausedRunStore`；`resetRuntimeData` 重置 `paused-runs.json`；补存储/错误/reset 单测

## 2. TicketAgent 快照恢复与幂等

- [x] 2.1 提取 TicketAgent 私有运行 helper（record/moveTo/invokeTool/finalize/escalate/failPlan/verifyApprovedAction/generate）并移除内存暂停 Map；接入 `pausedRuns` 依赖
- [x] 2.2 实现暂停落盘、`resume` 从快照恢复（状态推导、终态短路、跳过已执行动作/已验证、审批决定去重、删除快照）
- [x] 2.3 幂等键传递到工具上下文/Trace，并让 `escalate`/`update_ticket` 重复调用不重复追加副作用

## 3. 审批修改与 API/CLI

- [x] 3.1 `ApprovalService.decide` 支持 `modifiedArgs`（仅批准、保存 originalArgs/modified）；agent 恢复以批准 args 为准；补 service 单测
- [x] 3.2 API `decide` DTO/controller 支持 `modifiedArgs`；CLI 增加 `--modified-args`；更新 `app-runtime` 注入 `JsonPausedRunStore` 与现有测试构造

## 4. 测试、文档、审查与归档

- [x] 4.1 重启恢复集成测试（新 TicketAgent 实例 + JSON 存储：批准/拒绝路径、快照删除、重复恢复 `RUN_NOT_PAUSED`）
- [x] 4.2 终态幂等测试（模拟快照删除未发生，再恢复不重复执行动作/不重复修改工单/沙箱）；工具重复调用同 idempotencyKey 不重复副作用测试
- [x] 4.3 API/CLI 测试：修改参数批准执行、拒绝带 modifiedArgs 400/`INVALID_INPUT`、重启后的 runtime/API 恢复（如适用）
- [x] 4.4 写 `docs/adr/0005-durable-approvals.md`，更新 README；跑全量门禁 + `openspec validate add-durable-approvals --strict`
- [x] 4.5 OCR delegation 审查并修复问题，追加 S5 报告到 `docs/ocr-review-log.md`、S5 局部模块理解到 `docs/understanding-gates.md`
- [ ] 4.6 提交推送并归档 `add-durable-approvals`，同步主规格（新增 `durable-approvals`，更新 `guarded-resolution`），更新 `HANDOFF.md`
