# Proposal: add-structured-output-reliability

## Why

当前 `LlmClient`/`FakeLlm` 在模型适配层直接调用 Zod 解析，结构化输出一旦非法就会抛出异常中断整个 run，工单停留在 `in_progress`，既没有把校验错误反馈给模型重试，也没有记录可观测的修复过程。S3 需要把校验/修复/错误模型收口到可组合的核心管线，保证有限次重试、失败安全升级人工、全程写入 RunTrace。

## What Changes

- 调整 `LlmClient` 端口：`generate` 返回未校验的原始输出（`output: unknown`），Zod 校验从模型适配层移到核心管线；`FakeLlm` 只负责脚本化返回原始输出。
- 新增结构化输出管线：`callLlm` → `withValidation` → `withRepair`（默认最多 2 次修复，即最多 3 次尝试）；校验失败时把格式化错误通过 `repair` 上下文字段反馈给下一次调用。
- 新增结构化输出错误模型：`StructuredOutputError`（`code=VALIDATION_EXHAUSTED`、`task`、逐次 `attempts`、`errors`、累计 `usage`、`lastRawOutput`）；非校验类错误不重试、不伪装。
- `TraceEventType` 增加兼容的 `structured_output` 事件（phase=`validation_failed` / `recovered` / `exhausted`）；耗尽时记录 `error` 事件 `code=STRUCTURED_OUTPUT_EXHAUSTED` 并安全升级。
- `TicketAgent` 接入管线：可配置 `maxRepairAttempts`；Triage / Investigate / Diagnose 任一阶段结构化输出耗尽时调用 `escalate`、工单置 `escalated`、不执行任何动作、不留下 `in_progress`。
- 更新单测/集成测试、ADR 0003、README 与工程记录文档。

**本 change 不做**：真实模型/AI SDK 适配器、网络错误重试/退避、跨进程恢复、新的业务工具/状态、前端/SSE、修改 S2 检索逻辑。

## Capabilities

### New Capabilities

- `structured-output-reliability`: 对模型结构化输出做核心层 Zod 校验、带错误反馈的有限修复重试、错误模型、RunTrace 可观测与耗尽后的安全升级。

### Modified Capabilities

（无；现有 `ticket-intake` / `evidence-gathering` / `guarded-resolution` 行为契约保持不变，仅新增失败时的安全升级路径。）

## Impact

- `server/src/llm/`：`llm-client.ts`、`fake-llm.ts`、新增 `structured-output.ts` / `usage.ts`；导出更新。
- `server/src/contracts/trace.ts`：`TraceEventTypeSchema` 增加 `structured_output`（schemaVersion 仍为 1，无数据迁移）。
- `server/src/agent/ticket-agent.ts`：接入结构化输出管线、修复重试配置与耗尽升级；相关测试更新/新增。
- 新增 `docs/adr/0003-structured-output-pipeline.md`；无新增依赖。
