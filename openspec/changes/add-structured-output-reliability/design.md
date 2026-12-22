# Design: add-structured-output-reliability

## Context

S1–S2 中 `LlmClient.generate<T>` 直接调用 `request.outputSchema.parse`（由 `FakeLlm` 实现），非法输出会抛出异常并中断 run，工单停留在 `in_progress`；没有错误反馈重试、结构化输出事件或错误模型。需求见 `proposal.md` 与 `specs/`。

## Goals / Non-Goals

**Goals**：校验与修复管线在核心层可组合、可单测；有限次修复（默认 2 次）；错误反馈传给下一次调用；耗尽安全升级并完整落 Trace；不改业务工具/状态。

**Non-Goals**：真实模型适配器、网络重试/退避、流式输出、跨进程恢复、修改检索/工具/审批策略、新增依赖。

## Decisions

### 1. 模块与端口（写码前必答）

- **所属模块**：`llm`（core）负责 `LlmClient` 端口、`FakeLlm`、结构化输出管线与错误模型；`agent`（core）消费管线并决定升级；`contracts` 扩展 Trace 事件类型；无 infra 改动。
- **端口与 schema**：`LlmClient.generate(request: LlmRequest): Promise<LlmResult>` 中 `LlmRequest` 去掉泛型 `outputSchema`，`LlmResult.output` 改为 `unknown`（原始输出）；新增 `StructuredRequest<T>`（含 `outputSchema`）与 `StructuredGenerationResult<T>`。`TraceEventTypeSchema` 新增 `structured_output` 值；`RunTrace.schemaVersion` 仍为 1（兼容新增事件，无字段变更/迁移）。`promptVersion`/`schemaVersion` 仍由 RunTrace 顶层及各 `structured_output` 事件 payload 记录。
- **依赖方向**：`agent` 只 import `llm` 端口/管线与 `contracts`；`FakeLlm` 不依赖 agent；现有 `check:boundaries` 必须通过。
- **测试/评测**：管线与错误模型用 FakeLlm/纯函数单测；TicketAgent 用 FakeLlm 集成测试覆盖修复成功、耗尽升级、零修复；无需真实模型。新增 ADR `docs/adr/0003-structured-output-pipeline.md`。

### 2. 可组合管线

`server/src/llm/structured-output.ts` 提供函数组合，User 单测可直接测各层：

1. `callLlm(client): RawLlmCall`：`request => client.generate(request)`，只负责调用模型，不解析输出。
2. `withValidation(rawCall): ValidateStructuredFn`：调用 `outputSchema.safeParse(raw.output)`；成功返回 `{ ok: true, output, raw }`；失败用格式化 Zod issues 返回 `{ ok: false, errors, rawOutput, raw }`；底层调用抛出的错误（非校验错误）原样上抛，不被转成校验失败。
3. `withRepair(validate, { maxRepairAttempts=2, onEvent? }): StructuredGenerateFn`：
   - 总尝试次数 `maxAttempts = 1 + maxRepairAttempts`（要求 `maxRepairAttempts` 为非负整数）；
   - 第 1 次使用原始 `context`；第 `n>1` 次调用前把 `repair: { attempt: n, maxAttempts, previousErrors, instruction }` 合并进上下文（若原 context 是非数组对象则浅拷贝扩展，否则包成 `{ context, repair }`）；
   - 每次失败 `attempts.push({ attempt, ok: false, errors })`，触发 `onEvent({ type: 'validation_failed', task, attempt, maxAttempts, errors, willRetry })`；
   - 成功时累计 `attempts` 与 usage/latency，若 `attempt > 1` 触发 `recovered` 事件；返回 `StructuredGenerationResult`（`output`、`model`、`promptVersion`、`schemaVersion`、`usage` 累计、`latencyMs` 累计、`attempts`、`repaired`）；
   - 最后一次仍失败时触发 `exhausted` 事件并抛出 `StructuredOutputError`；
   - 观察者事件通过 `await` 顺序触发。
4. `createStructuredOutput(client, options)` 组合 `withRepair(withValidation(callLlm(client)))`；`TicketAgent` 使用它。

### 3. 错误模型与 Trace 事件

- `StructuredOutputError extends Error`：`code: 'VALIDATION_EXHAUSTED'`、`task`、`attempts`（`{attempt, ok, errors}[]`）、`errors`（最后一次错误列表）、`usage`（累计）、`lastRawOutput`。
- `StructuredOutputEvent`：`type: 'validation_failed' | 'recovered' | 'exhausted'`、`task`、`attempt`、`maxAttempts`、`errors`、`willRetry?`。
- `TraceEventTypeSchema` 增加 `structured_output`。`TicketAgent` 的 observer 将事件写成 `structured_output` 事件（关联当前状态，payload 含 `phase`、`task`、`attempt`、`maxAttempts`、`errors`、`willRetry`、`promptVersion`、`schemaVersion`）。
- `TicketAgent` 捕获 `StructuredOutputError`：先把 `error.usage` 合并进 Trace `usage`，记录 `error` 事件 `{ code: 'STRUCTURED_OUTPUT_EXHAUSTED', task, attempts: error.attempts.length, errors: error.errors }`，然后调用 `escalateAndFinish(...)`，工单由 `escalate` 工具置为 `escalated`；不执行任何动作。覆盖 Triage、Investigate、Diagnose 三处模型调用。
- 未知的 `usage` 合并复用 `llm/usage.ts` 的 `mergeTraceUsage`，避免在 Agent 内重复实现。

### 4. FakeLlm 适配

`FakeLlm` 去除 `outputSchema` 参数，按脚本直接返回原始 `output`（`LlmResult.output: unknown`）；脚本耗尽时抛普通 `Error`（非校验错误，不触发修复重试）。修复测试通过脚本函数检查重试上下文中的 `repair.previousErrors`，并依次返回非法/合法对象。

## Risks / Trade-offs

- 修复重试增加延迟与 token 成本 → 默认最多 3 次尝试、上限可配置；Trace 记录每次尝试与累计 usage（FakeLlm 仍为 null，不编造数字）。
- 把校验移到核心层改变了 `LlmClient` 契约 → 同步更新 FakeLlm、Agent、测试与设计说明；后续真实适配器只需返回原始输出。
- Trace 新增事件类型 → `schemaVersion` 保持 1 且不影响旧事件解析；如未来移除/改字段再升版本迁移。
- 非校验类错误不重试 → 明确区分错误类型，避免把网络/运行时错误伪装成 schema 问题；网络重试留给后续真实模型适配切片。

## Migration Plan

无持久化迁移；已有 Trace/JSON 数据仍可解析（新增枚举值兼容）。旧 `LlmClient.generate<T>` 调用点全部迁移到 `StructuredOutput` 管线。

## Open Questions

无。
