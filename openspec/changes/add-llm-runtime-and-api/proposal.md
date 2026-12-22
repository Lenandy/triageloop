# Proposal: add-llm-runtime-and-api

## Why

S3 已让结构化输出可修复与安全升级，但运行时仍只有测试用 `FakeLlm`，没有真实模型适配器、token 预算、可调用的 API/CLI 和默认组合根。S4 需要接入 Vercel AI SDK 的 OpenAI 兼容模型（用户已同意新增 `ai` + `@ai-sdk/openai-compatible`，密钥由用户自行放在 `.env`），把 token 预算与完整 usage/成本/模型信息写入 RunTrace，并提供覆盖三类工单的 REST API 与 CLI。

## What Changes

- 新增 `OpenAICompatibleLlmClient`（`infra`）：基于 `ai` + `@ai-sdk/openai-compatible`，从 `.env`/环境变量读取 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`，支持按任务覆盖模型（`LLM_TRIAGE_MODEL` / `LLM_INVESTIGATE_MODEL` / `LLM_DIAGNOSE_MODEL`），可选从每百万 token 价格计算 `costUsd`；原始 JSON 解析失败时返回原文本交给核心 Zod 校验/修复链；不打印、不写入 Trace 密钥。
- 新增 `LlmConfigError` / `LlmProviderError` / `UnavailableLlmClient`；缺少模型配置时服务仍可启动，`GET /health` 正常，运行工单返回 503 配置错误。
- 上下文预算升级：新增确定性 `estimateTokenCount` 与 `maxTokens` 预算（默认 3000 token，同时保留 12,000 字符上限/兼容），仍按既定优先级裁剪且系统/schema 永不裁剪。
- TicketAgent 对每次成功结构化调用记录 `llm_call` Trace 事件（task、实际 model、prompt/schema 版本、attempts、repaired、usage、latencyMs）；顶层 RunTrace 继续记录累计 usage 与总延迟。`TraceEventTypeSchema` 增加 `llm_call`（兼容新增，无迁移）。
- 新增纯应用服务 `TicketRuntimeService`（创建/查询工单、运行、查询 Run、审批决定、恢复运行）与 NestJS API：`/tickets`、`/tickets/:id/run`、`/approvals/:id/decide`、`/runs/:runId`、`/runs/:runId/resume`；错误映射到 400/404/409/502/503。
- 新增组合根 `app-runtime.ts` 与 CLI `cli/run-ticket.ts`（支持 `--ticket` / `--message`、`--decision approve|reject`、`--json`；审批在同一进程内完成）；默认检索在未配置 `EMBEDDING_MODEL_PATH` 时用 `Bm25Retriever`，配置后使用 `HybridRetriever`。
- 更新 `.env.example`、README、ADR 0004 与相关测试；真实模型冒烟由用户配置 `.env` 后执行（不在仓库写入任何真实密钥）。

**本 change 不做**：SSE/前端、审批跨进程恢复与幂等键、SQLite、SSE 流式输出、多 Agent、MCP/Docker、鉴权/多租户、重置/评测 harness 改造。

## Capabilities

### New Capabilities

- `llm-provider`: OpenAI 兼容真实模型适配器、配置校验、按任务模型分级、usage/成本映射、非校验错误隔离与密钥保护。
- `ticket-runtime-api`: 工单运行时应用服务、REST API、CLI 与组合根，覆盖三类工单与审批决定/恢复。
- `token-budgeting`: 上下文 token 估算与预算裁剪，保证系统/输出 schema 不被裁剪并维持既定优先级。

### Modified Capabilities

（无；现有 intake / evidence / guarded-resolution / structured-output / retrieval-evaluation 行为保持兼容，仅新增可观测事件与运行时入口。）

## Impact

- 新增依赖 `ai` 与 `@ai-sdk/openai-compatible`（版本锁定在 `server/pnpm-lock.yaml`，已获用户同意）。
- `server/src/llm/` 新增错误类型/不可用客户端；`infra/` 新增 OpenAI 兼容适配器；`agent/context-builder.ts` 与 `agent/ticket-agent.ts` 增加 token 预算与 `llm_call` 事件；`contracts/trace.ts` 增加 `llm_call`。
- 新增 `server/src/runtime/`、`server/src/api/`、`server/src/app-runtime.ts`、`server/src/cli/run-ticket.ts`；`app.module.ts` / `main.ts` 接入默认组合根与环境文件加载；边界检查加入 `@ai-sdk` 核心禁令与 `runtime` 核心模块。
- 不修改检索/工具/审批既有契约；现有 110 个测试保持通过并新增 API/CLI/适配器/预算测试。
