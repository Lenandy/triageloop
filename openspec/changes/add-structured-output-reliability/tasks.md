# Tasks

## 1. LlmClient 原始输出与 FakeLlm 调整

- [x] 1.1 调整 `LlmClient`/`FakeLlm`：去掉适配层 Zod 解析，`output` 为 `unknown`；抽取 `mergeTraceUsage` 到 `llm/usage.ts`；更新 `FakeLlm` 单测（原始输出、脚本耗尽、函数步骤）
- [x] 1.2 更新现有调用点/测试的 `LlmRequest` 类型（不再传 `outputSchema`），确认 `pnpm typecheck` 通过

## 2. 结构化输出校验/修复管线与错误模型

- [x] 2.1 实现 `server/src/llm/structured-output.ts`：`callLlm`、`withValidation`、`withRepair`、`createStructuredOutput`、`StructuredOutputError`、观察者事件与 repair 上下文注入
- [x] 2.2 单测覆盖：首次成功、失败后带错误反馈修复、修复耗尽（默认/零重试）、usage 累计、非校验错误不重试、观察者事件顺序
- [x] 2.3 在 `TraceEventTypeSchema` 增加 `structured_output` 并补 contracts 单测；确认 `schemaVersion` 仍为 1

## 3. TicketAgent 接入与耗尽安全升级

- [x] 3.1 `TicketAgent` 使用结构化输出管线与 `maxRepairAttempts` 配置；通过 observer 写入 `structured_output` Trace 事件；耗尽时合并 usage、记录 `error(STRUCTURED_OUTPUT_EXHAUSTED)` 并 `escalateAndFinish`
- [x] 3.2 集成测试覆盖：Triage 非法后修复成功；Investigate/Diagnose 修复成功；Triage 耗尽升级（工单 escalated、无 action_executed、无 in_progress）；零修复配置；非校验错误不触发修复；原有全部测试保持通过

## 4. 文档、质量门禁与归档

- [x] 4.1 写 `docs/adr/0003-structured-output-pipeline.md`，更新 README 说明有限修复与 Trace 事件/配置
- [x] 4.2 跑 `typecheck`/`lint`/`test`/`validate:data`/`check:boundaries`/`build`/`test:e2e`/`openspec validate add-structured-output-reliability --strict`
- [x] 4.3 执行 OCR delegation 审查，修复 Critical/High 与必要 Medium/Low，复跑门禁；追加 S3 报告到 `docs/ocr-review-log.md`、S3 局部模块理解到 `docs/understanding-gates.md`
- [ ] 4.4 提交推送并归档 `add-structured-output-reliability`，同步主规格（新增 `structured-output-reliability`），更新 `HANDOFF.md`
