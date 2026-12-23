# Design: add-llm-transport-retry

## Context

`server/src/infra/openai-compatible-llm-client.ts` 通过 Vercel AI SDK（`ai` + `@ai-sdk/openai-compatible`）调用 OpenAI 兼容接口，当前 `defaultGenerateText` 显式传 `maxRetries: 0` 且只在 `generate()` 外层用 try/catch 包裹为 `LlmProviderError`。瞬时 429/5xx/网络/超时会直接让工单运行失败。核心 `llm/structured-output.ts` 的 repair 重试只针对 JSON Schema 校验失败，不应与传输重试混淆。

## Goals / Non-Goals

**Goals**：在适配器内集中实现有限重试、请求超时、指数退避+抖动、`Retry-After`、错误分类与配置校验；测试完全离线且不真实等待；错误不泄露 key；成功 usage/成本语义不变。

**Non-Goals**：修改结构化输出 repair 逻辑、流式模型接口、持久化重试队列、Circuit Breaker、供应商特定限流、`agents/` 子项目传输层、修改 RunTrace/API 契约。

## Decisions

1. **重试位置**：在 `OpenAiCompatibleLlmClient.generate` 内包装 `generateTextImpl`，保持 AI SDK `maxRetries: 0`，避免两层重试策略叠加。`GenerateTextCallOptions` 增加 `timeoutMs`；`defaultGenerateText` 在 `timeoutMs > 0` 时创建 `AbortSignal.timeout(timeoutMs)` 并传 `abortSignal` 给 `generateText`。`latencyMs` 仍按整个 `generate` 耗时计算（含等待与所有尝试）。
2. **配置与默认值**（构造参数 + 环境变量）：
   - `maxRetries` / `LLM_MAX_RETRIES`：默认 2，整数 0–10；0 表示不重试（总尝试 1 次）。
   - `retryBaseDelayMs` / `LLM_RETRY_BASE_DELAY_MS`：默认 500，非负整数。
   - `retryMaxDelayMs` / `LLM_RETRY_MAX_DELAY_MS`：默认 8000，非负整数。
   - `timeoutMs` / `LLM_TIMEOUT_MS`：默认 60000，正整数。
   非法值抛 `LlmConfigError`，消息包含环境变量名/参数名，不包含 key。
3. **错误分类**（`isRetryableError`，沿 `cause` 链最多 5 层遍历）：
   - 先查找 HTTP 状态（`statusCode`/`status`/`response.status` 等）：408/425/429/5xx 可重试，其余 4xx 不可重试（状态码权威）。
   - 其次 `isRetryable` 布尔：true 可重试，false 不可重试。
   - 再查网络错误码（`code`/`errno`）：`ECONNRESET`/`ECONNREFUSED`/`ETIMEDOUT`/`EPIPE`/`EAI_AGAIN`/`ENOTFOUND`/`UND_ERR_*`/`ABORT_ERR`。
   - 再查错误名 `TimeoutError`/`AbortError`/`APIConnectionError`/`APIConnectionTimeoutError`/`FetchError` 或消息模式（`fetch failed`、`network`、`socket hang up`、`timeout`、`rate limit`、`too many requests`、`service unavailable`、`bad gateway`、`gateway timeout`、连接重置/拒绝等）。
   - 其他未知普通错误返回 false，避免盲目重试。
4. **退避算法**：第 `attempt` 次失败（`attempt` 从 1 开始）的指数底为 `base * 2^(attempt-1)`，抖动为 `base * (0.5 + random * 0.5)`（即指数值的 50%–100%，`random` 默认 `Math.random`，可注入；可注入值裁剪到 [0,1]），结果四舍五入并限制在 `[0, maxDelay]`。若存在 `Retry-After`（从错误/响应头大小写不敏感读取），优先使用：纯数字按秒解析，否则按 HTTP-date 与当前时间差解析；结果非负并限制到 `maxDelay`。仅在 `attempt < totalAttempts` 时调用 `sleepImpl`（默认 `setTimeout`，可注入）。
5. **失败消息**：`LLM request failed for task "<task>" using model "<model>" after <attempts> attempt(s)`；不拼接上游错误消息或密钥。`cause` 保留原错误对象（与既有行为一致）。成功路径 usage/成本计算不变。
6. **测试**：扩充 `server/src/infra/openai-compatible-llm-client.spec.ts`，使用 `sleepImpl`/`randomImpl`/`generateTextImpl` 注入：503→429→成功、401/400 立即失败、重试耗尽（含 0 重试）、`Retry-After` 秒值及与最大延迟上限、网络 `ECONNRESET` 与 `TimeoutError` 重试、未知错误不重试、配置默认值与非法值、超时参数传入、错误不泄露 key。

## Risks / Trade-offs

- 默认增加最多 2 次重试会延长失败路径最坏耗时（3×超时 + 退避），但可由 `LLM_MAX_RETRIES=0` / `LLM_TIMEOUT_MS` 调整；默认 60s/次对 DeepSeek 足够。
- 以状态码为先可避免把 400 等错误误判为可重试；但若供应商在 400 中包装限流信息则不会重试，属保守选择。
- 成功结果未记录重试次数（不改 Trace 契约）；`latencyMs` 已可反映总耗时。后续如需可将 attempts 纳入 `LlmResult`/Trace。

## Migration Plan

无数据/接口迁移；默认行为从“不重试”变为“最多重试 2 次”，可通过环境变量关闭。回滚还原适配器与测试/文档改动即可。

## Open Questions

无。
