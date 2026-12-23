# ADR 0010：LLM 传输层重试、超时与退避

- **状态**：Accepted
- **日期**：2026-12-23
- **关联变更**：`add-llm-transport-retry`

## 背景

`OpenAiCompatibleLlmClient` 调用 Vercel AI SDK `generateText` 时固定 `maxRetries: 0`，任何瞬时 429 限流、5xx、网络抖动或请求超时都会直接抛出 `LlmProviderError`，API 映射为 502。核心的结构化输出 repair 重试只处理 JSON Schema 校验失败，不覆盖传输失败。需要在适配器内增加可控、可测、可配置的传输重试与超时，并保持密钥与安全边界不变。

## 决策

1. **重试位置与 AI SDK 配置**
   - 在 `OpenAiCompatibleLlmClient.generate` 中包装 `generateTextImpl` 循环；继续向 AI SDK 传 `maxRetries: 0`，避免 SDK 重试与适配器重试叠加。
   - `GenerateTextCallOptions` 增加 `timeoutMs`；默认 `generateText` 用 `AbortSignal.timeout(timeoutMs)` 传 `abortSignal`。`latencyMs` 覆盖全部尝试与等待；usage 只取最终成功响应。
2. **环境变量与默认值**
   - `LLM_MAX_RETRIES`：默认 2，整数 0–10（额外重试次数；0 = 只尝试一次，共 1 次）。
   - `LLM_RETRY_BASE_DELAY_MS`：默认 500，整数 0–600000。
   - `LLM_RETRY_MAX_DELAY_MS`：默认 8000，整数 0–600000。
   - `LLM_TIMEOUT_MS`：默认 60000，整数 1–3600000（每次尝试）。
   - 构造参数 `maxRetries` / `retryBaseDelayMs` / `retryMaxDelayMs` / `timeoutMs` 同名校验；非法值抛 `LlmConfigError`，消息含环境变量名且不含 API key。
3. **错误分类**（沿 `cause` / `lastError` / `originalError` 链最多 6 层）：
   - HTTP 状态码优先（`statusCode` / `status` / `response.status`）：408、425、429、5xx 可重试；其他 4xx 与未知状态不可重试。
   - 其次 `isRetryable` 布尔；再查网络错误码（`ECONNRESET`、`ECONNREFUSED`、`ETIMEDOUT`、`EPIPE`、`EAI_AGAIN`、`ENOTFOUND`、`EHOSTUNREACH`、`ENETUNREACH`、`ABORT_ERR`、`UND_ERR_*`）；再查 `TimeoutError`/`AbortError`/`APIConnection*`/`FetchError` 或网络/超时消息模式。
   - 未知普通 `Error` 不重试，避免盲目放大失败。
4. **退避与 `Retry-After`**
   - 第 N 次失败等待 `base * 2^(N-1) * (0.5 + random * 0.5)`（随机数可注入并裁剪到 [0,1]），结果四舍五入并限制在 `[0, maxDelay]`。
   - 若错误/响应头含 `Retry-After`（大小写不敏感；秒数或 HTTP-date），优先采用并限制在 `maxDelay` 内。
   - `sleepImpl`/`randomImpl` 可注入；默认 `setTimeout`/`Math.random`。
5. **失败处理**：成功不写额外 Trace 字段；耗尽或不可重试抛 `LlmProviderError`，消息为 `LLM request failed for task "<task>" using model "<model>" after <n> attempt(s)`，保留原错误为 `cause`，不拼接密钥。API 错误映射（502）不变。
6. **测试**：`server/src/infra/openai-compatible-llm-client.spec.ts` 注入 fake 模型/休眠/随机数，覆盖瞬时 503→429→成功（usage 仅取成功响应）、非重试 4xx 立即失败、重试耗尽与 0 重试、`Retry-After` 及上限、网络 `ECONNRESET` / `TimeoutError`、未知错误、env/构造参数校验、超时参数传递、错误不含 key；不访问真实网络、不使用真实等待。

## 后果

- 默认失败路径最多 3 次尝试（2 次重试）+ 退避；可用 `LLM_MAX_RETRIES=0` 或调整超时/延迟关闭或调优。
- 成功响应语义、成本计算、Trace 契约与核心状态机不变；重试次数暂未单独记录，`latencyMs` 可反映总耗时。
- 结构化输出 repair 仍是独立层：传输重试成功但 JSON 不合法时继续进入原有 repair 流程。
