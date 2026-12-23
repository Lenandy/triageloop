# llm-transport-resilience Specification

## Purpose

为 OpenAI 兼容 LLM 适配器增加可配置的传输层重试、超时与退避，覆盖可恢复的限流、服务端错误、网络抖动和超时，同时保持非重试错误快速失败与密钥安全。

## Requirements

### Requirement: 可配置的传输重试与超时

`OpenAiCompatibleLlmClient` SHALL 在传输层对可重试失败进行有限次重试：`LLM_MAX_RETRIES`（默认 2，范围 0–10）表示额外重试次数；`LLM_TIMEOUT_MS`（默认 60000，正整数）表示每次尝试的超时时间，并通过 `AbortSignal` 传给模型调用。SHALL 保持向 AI SDK 传入 `maxRetries: 0`，由适配器自身统一控制重试。所有配置 MUST 校验；非法值 MUST 抛出包含环境变量名的 `LlmConfigError`，且错误消息不得包含 API key。

#### Scenario: 瞬时服务端失败后重试成功

- **WHEN** 前两次调用分别以 HTTP 503、HTTP 429 失败，第三次返回合法响应，且 `LLM_MAX_RETRIES=2`
- **THEN** 适配器共调用模型 3 次并返回第三次响应；usage 仅取成功响应，`latencyMs` 覆盖全部尝试与等待

#### Scenario: 非重试错误立即失败

- **WHEN** 模型调用以 HTTP 400、401、403 或 404 失败
- **THEN** 适配器不等待、不重试，立即抛出 `LlmProviderError`

#### Scenario: 重试耗尽

- **WHEN** 所有尝试均为可重试失败且达到 `LLM_MAX_RETRIES` 上限
- **THEN** 适配器抛出 `LlmProviderError`，消息包含任务、模型与尝试次数，且不包含 API key；重试次数为 0 时只尝试一次

#### Scenario: 非法配置明确失败

- **WHEN** `LLM_MAX_RETRIES` 非整数/超出范围，或 `LLM_TIMEOUT_MS` 不是正整数，或退避参数非法
- **THEN** 创建客户端时抛出包含对应环境变量名的 `LlmConfigError`，不发起任何模型调用

### Requirement: 可重试错误分类

适配器 SHALL 将以下失败视为可重试：HTTP 408、425、429、所有 5xx；网络/连接类错误（如 `ECONNRESET`、`ECONNREFUSED`、`ETIMEDOUT`、`EPIPE`、`EAI_AGAIN`、`ENOTFOUND`、`UND_ERR_*`，或 `fetch failed` 类错误）；超时/中止错误（`TimeoutError`/`AbortError`），以及带 `isRetryable: true` 的错误。HTTP 4xx（除 408/425/429）与未知普通错误 MUST NOT 重试。

#### Scenario: 网络错误与超时可恢复

- **WHEN** 模型调用抛出 `cause.code=ECONNRESET` 的网络错误或 `TimeoutError`，随后一次调用成功
- **THEN** 适配器重试并返回成功结果，总调用次数为 2

#### Scenario: 未知错误不盲目重试

- **WHEN** 模型调用抛出无状态码、无网络错误码、非超时的普通 `Error`
- **THEN** 适配器立即抛出 `LlmProviderError`，不进行退避等待

### Requirement: 指数退避、抖动与 Retry-After

适配器 SHALL 在每次重试前等待：基础延迟为 `LLM_RETRY_BASE_DELAY_MS`（默认 500，非负整数），按尝试序号指数增长并叠加抖动，且不超过 `LLM_RETRY_MAX_DELAY_MS`（默认 8000，非负整数）。若错误携带 `Retry-After` 响应头（秒数或 HTTP-date），SHALL 优先采用该值并同样受最大延迟上限约束。休眠实现 MUST 可注入以便测试不使用真实等待。

#### Scenario: 指数退避与抖动可预测

- **WHEN** 注入固定随机数与记录型 `sleepImpl`，连续发生可重试失败
- **THEN** 等待时长按指数递增、不超过最大延迟，且仅在仍有下一次尝试时等待

#### Scenario: 尊重 Retry-After

- **WHEN** 上游返回 HTTP 429 且 `Retry-After: 2`
- **THEN** 下一次尝试前等待 2000ms（若超过 `LLM_RETRY_MAX_DELAY_MS` 则按上限等待），而不是默认指数延迟

#### Scenario: 自动化测试不真实等待

- **WHEN** 执行 `pnpm --dir server test`
- **THEN** 重试测试通过注入 `sleepImpl`/`randomImpl`/`generateTextImpl` 完成，不访问真实模型、不使用真实等待定时器
