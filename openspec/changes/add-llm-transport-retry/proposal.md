# Proposal: add-llm-transport-retry

## Why

TriageLoop 的 OpenAI 兼容 LLM 适配器目前调用 `generateText` 时设置 `maxRetries: 0`，任何瞬时网络抖动、超时、429 限流或 5xx 都会立刻变成 `LlmProviderError`（API 映射为 502），真实工单运行因此中断。核心已有“结构化输出校验/修复重试”，但那不覆盖传输层失败。补充受控的传输重试与退避可提升真实模型运行稳定性，同时保持行为可测、可配置、不泄露密钥。

## What Changes

- 在 `OpenAiCompatibleLlmClient` 中增加传输层重试循环（默认最多重试 2 次，即最多 3 次尝试），关闭 AI SDK 自带重试（继续传 `maxRetries: 0`）以避免重复重试叠加。
- 仅对可重试失败重试：HTTP 408 / 425 / 429 / 5xx、网络错误（连接重置/拒绝/EOF/DNS 等）与请求超时；HTTP 400/401/403/404 等非重试状态与未知错误立即失败。
- 指数退避 + 抖动（`LLM_RETRY_BASE_DELAY_MS` 默认 500、`LLM_RETRY_MAX_DELAY_MS` 默认 8000），并尊重上游 `Retry-After`（秒或 HTTP-date，受最大退避上限约束）。
- 每次模型请求使用 `AbortSignal.timeout` 设置超时（`LLM_TIMEOUT_MS` 默认 60000），超时作为可重试失败处理。
- 所有新配置可通过环境变量或构造参数设置并严格校验；非法值抛出包含变量名的 `LlmConfigError`，不包含密钥。
- 成功结果仍只使用最终成功响应的 usage；`latencyMs` 覆盖全部尝试；耗尽重试抛出带尝试次数的 `LlmProviderError`，不暴露 key。
- 测试注入 `generateTextImpl`、`sleepImpl`、`randomImpl`，覆盖瞬时失败恢复、非重试错误、耗尽重试、`Retry-After`、网络/超时、配置校验；不访问真实网络、不使用真实定时器等待。
- 更新 README 环境变量说明、ADR 0010、OCR/理解关记录。

**本 change 不做**：结构化输出 repair 重试策略修改、流式模型接口、跨进程持久化重试队列、Circuit Breaker、模型供应商特定限流算法、修改 `agents/` 子项目。
