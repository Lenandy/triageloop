# Tasks

## 1. 实现

- [x] 1.1 `openai-compatible-llm-client.ts`：新增重试/退避/超时配置与默认值、校验（构造参数 + env `LLM_MAX_RETRIES`/`LLM_RETRY_BASE_DELAY_MS`/`LLM_RETRY_MAX_DELAY_MS`/`LLM_TIMEOUT_MS`），`GenerateTextCallOptions.timeoutMs` + `AbortSignal.timeout`
- [x] 1.2 实现可重试错误分类（状态码/网络码/超时/`isRetryable`/cause 链）、指数退避+抖动、`Retry-After` 解析、可注入 `sleepImpl`/`randomImpl`；失败消息含尝试次数且不含 key

## 2. 测试

- [x] 2.1 扩充 `server/src/infra/openai-compatible-llm-client.spec.ts`：瞬时失败重试成功、非重试 4xx 快速失败、耗尽重试/0 重试、`Retry-After` 与上限、网络/超时可恢复、未知错误不重试、配置校验、无 key 泄露
- [x] 2.2 `pnpm --dir server typecheck`、`pnpm --dir server lint`、`pnpm --dir server test` 通过

## 3. 文档与交付

- [x] 3.1 更新 README 环境变量/重试说明；新增 `docs/adr/0010-llm-transport-retry.md`
- [x] 3.2 运行全量相关门禁（含 `openspec validate add-llm-transport-retry --strict`、server e2e/build/boundaries、web/agents 不回归）
- [x] 3.3 OCR delegation 审查、追加 `docs/ocr-review-log.md` 与 `docs/understanding-gates.md`，更新 HANDOFF
- [x] 3.4 提交推送、归档并同步主规格 `llm-transport-resilience`、打 tag（如 `v0.4.0`）
