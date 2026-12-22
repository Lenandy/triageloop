# ADR 0003：结构化输出校验、有限修复与错误模型

- **状态**：Accepted
- **日期**：2026-12-22
- **关联变更**：`add-structured-output-reliability`（S3）

## 背景

S1–S2 中 `LlmClient.generate<T>` 在 `FakeLlm` 内直接执行 `outputSchema.parse`。输出非法时异常直接中断 `TicketAgent.runTicket`，工单停留在 `in_progress`，没有把校验错误反馈给模型重试，也没有结构化输出相关的 Trace 事件和错误模型。S3 需要把校验/修复/观测收口到核心层，并保证耗尽后安全升级人工。

## 决策

1. **端口收窄为原始输出**：`LlmClient.generate(request: LlmRequest): Promise<LlmResult>` 不再接收或解析 `outputSchema`，`LlmResult.output` 为 `unknown`。`FakeLlm` 仅按脚本返回原始输出；Zod 校验移到核心管线。这样适配器不承担业务 schema 规则，后续真实模型适配器只需返回原始结果。
2. **可组合管线**：`llm/structured-output.ts` 提供 `callLlm(client)` → `withValidation(rawCall)` → `withRepair(validate, options)`，由 `createStructuredOutput(client, options)` 组合。
   - 校验用 `safeParse`，Zod issues 格式化为 `path: message` 数组；
   - 修复默认 `maxRepairAttempts=2`（总尝试数最多 3 次，非负整数可配置）；
   - 第 2 次及之后的调用在上下文中附加 `repair: { attempt, maxAttempts, previousErrors, instruction }`；
   - 底层调用抛出的非校验错误原样上抛，不进入修复循环。
3. **错误模型**：`StructuredOutputError { code: 'VALIDATION_EXHAUSTED', task, attempts, errors, usage, lastRawOutput }`；`withRepair` 累计每次尝试的 usage 与 latency，成功返回 `StructuredGenerationResult`。
4. **Trace 事件**：`TraceEventTypeSchema` 增加 `structured_output`（`phase: validation_failed | recovered | exhausted`、`task`、`attempt`、`maxAttempts`、`errors`、`willRetry`、`promptVersion`、`schemaVersion`）。`schemaVersion` 保持 1，无字段变更/迁移。
5. **Agent 耗尽安全升级**：`TicketAgent` 使用管线并在 Triage / Investigate / Diagnose 捕获 `StructuredOutputError`：合并累计 usage、记录 `error(STRUCTURED_OUTPUT_EXHAUSTED)`，调用 `escalateAndFinish` 让工单变 `escalated`、不执行任何动作、不会停留在 `in_progress`。

## 后果

- 非法结构化输出不会直接崩溃整个 run；可在有限次数内带错误反馈自修复，仍失败则转人工并完整留痕。
- `LlmClient` 契约变化已同步 FakeLlm、Agent 与单测；真实适配器实现更简单。
- 修复尝试会增加延迟/成本，但受 `maxRepairAttempts` 限制并在 Trace 中累计记录（FakeLlm 仍为 `source=fake`、token/成本为 `null`，不编造数字）。
- 网络/运行时错误不属于 schema 校验失败，不在本层重试；后续真实模型适配切片再处理传输错误与退避。
