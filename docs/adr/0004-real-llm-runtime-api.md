# ADR 0004：真实模型适配、Token 预算与运行时 API/CLI

- **状态**：Accepted
- **日期**：2026-12-22
- **关联变更**：`add-llm-runtime-and-api`（S4）

## 背景

S1–S3 形成了确定性闭环与可靠的结构化输出管线，但只有测试用 `FakeLlm`、字符预算，没有真实模型适配器、可调用的 API/CLI 和默认组合根。用户已同意新增 `ai@^7.1.16` 与 `@ai-sdk/openai-compatible@^3.0.110`，真实模型配置由用户后续自行写入 `.env`（本轮未读取/写入真实密钥）。

## 决策

1. **真实模型适配器放在 `infra`**：`OpenAiCompatibleLlmClient` 是唯一 import `ai`/`@ai-sdk/*` 的文件；核心 `llm/agent/runtime` 禁止导入 AI SDK（`check-boundaries.mjs` 增加 `@ai-sdk/*` 禁令，核心模块加入 `runtime`）。
   - 配置来自 `LLM_PROVIDER`（空或 `openai-compatible`）、`LLM_BASE_URL`、`LLM_MODEL`、可选 `LLM_API_KEY`；支持 `LLM_TRIAGE_MODEL`/`LLM_INVESTIGATE_MODEL`/`LLM_DIAGNOSE_MODEL` 按任务分级模型；
   - 可选 `LLM_INPUT_COST_PER_1M`/`LLM_OUTPUT_COST_PER_1M` 同时填写才计算 `costUsd`，否则为 `null`；
   - `generateText({ model, prompt, temperature: 0, maxRetries: 0 })`；模型返回文本通过 `parseModelJsonOutput` 尝试提取 JSON（整段/代码块/前后说明），失败返回原文本让核心校验/修复链工作；`repair` 上下文以错误列表写入 prompt；
   - 错误包装为 `LlmConfigError` / `LlmProviderError`，消息不包含 API key；未配置时 `UnavailableLlmClient` 让服务仍可启动，运行接口映射为 503。
2. **Token 预算**：`agent/context-builder.ts` 增加确定性 `estimateTokenCount`（CJK 约 1 token/字，其他约 4 字符/token）与 `maxTokens`；默认 `TicketAgent` 使用 3000 token 并保留 12,000 字符上限，裁剪顺序与 system/schema 不可裁保持不变；预算字段扩展为 `maxTokens`/`estimatedTokens`。
3. **`llm_call` 可观测事件**：每次成功结构化调用写 `llm_call` 事件（task、实际 model、promptVersion、schemaVersion、attempts、repaired、usage、latencyMs）；顶层 RunTrace 继续累计 usage 与总延迟。`TraceEventTypeSchema` 增加 `llm_call`（兼容新增，schemaVersion 仍为 1）。
4. **运行时与入口**：
   - `runtime/TicketRuntimeService` 纯应用服务：创建/查询工单、运行、查询 Run、审批决定/查询、恢复；
   - `api/` NestJS controllers 只做 Zod DTO 校验、错误映射（400/404/409/502/503）与转发，不直接 import infra；REST 路径：`/tickets`、`/tickets/:id`、`/tickets/:id/run`、`/approvals/:id`、`/approvals/:id/decide`、`/runs/:runId`、`/runs/:runId/resume`；
   - `app-runtime.ts` 组合根：JSON stores、文档加载、默认检索（未配置 `EMBEDDING_MODEL_PATH` 用 BM25，配置后用 Hybrid）、LLM、工具注册表、Agent、ApprovalService、RuntimeService；`AppModule` 以 `allowUnconfiguredLlm` 提供 `TICKET_RUNTIME_SERVICE`，`main.ts` 与 CLI 入口调用 Node `process.loadEnvFile` 加载存在的 `.env`（不打印内容）；
   - CLI `run:ticket`：`--ticket` 或 `--message`，`--decision approve|reject`（默认 reject，避免自动批准写操作），同进程内完成审批与恢复，支持 `--json`；`runTicketCli` 可注入 runtime 以便测试。
5. **测试策略**：适配器单测注入 `generateTextImpl`，不访问网络；API 用 Nest 测试模块 + 临时 JSON 存储 + FakeLlm；CLI 注入 FakeLlm runtime；另测 AppModule 未配置模型时健康检查 200、运行接口 503。真实模型冒烟由用户配置 `.env` 后执行，本轮不读取真实密钥。

## 后果

- 真实模型可通过 OpenAI 兼容接口或本地网关接入，核心校验/修复/审批/工具白名单保持不变；真实 usage/cost/model 进入 RunTrace。
- 真实模型输出为 JSON 文本解析而非 AI SDK 原生结构化输出，换取校验/修复管线统一与可测试性；后续可在适配器增强 JSON 模式，但核心校验不后移。
- token 估算是启发式，不等同于真实 tokenizer；真实 usage 以服务商返回为准，不混用、不编造。
- API 当前无鉴权，定位本地 MVP；审批暂停仍是进程内状态，跨进程恢复与幂等由后续 `add-approval-gate` / S5 处理；真实模型冒烟与评测待用户配置 `.env` 后验收。
