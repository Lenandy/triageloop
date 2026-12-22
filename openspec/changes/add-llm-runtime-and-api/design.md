# Design: add-llm-runtime-and-api

## Context

S1–S3 已交付确定性闭环、检索/评测、结构化输出修复与升级，但还没有真实模型适配器、token 预算、默认组合根或可调用的 API/CLI。用户已同意新增 `ai@^7.1.16` 与 `@ai-sdk/openai-compatible@^3.0.110`，真实模型配置由用户后续自行写入 `.env`，本轮不读取或写入真实密钥。需求见 `proposal.md` 与 `specs/`。

## Goals / Non-Goals

**Goals**：真实 OpenAI 兼容适配器（原始输出交给核心校验/修复）；token 预算；`llm_call` 可观测事件；纯应用服务 + NestJS API + CLI；三类工单可端到端运行（测试用 FakeLlm，真实模型由用户配置 `.env` 验收）。

**Non-Goals**：SSE/前端、审批跨进程持久化与幂等键（S5）、SQLite、MCP/Docker、鉴权/多租户、传输层重试策略、修改 S2 检索或工具策略。

## Decisions

### 1. 模块、端口与依赖方向（写码前必答）

- **模块划分**：
  - `contracts`：`TraceEventTypeSchema` 新增 `llm_call`（兼容新增，`schemaVersion` 仍为 1，无数据迁移）。
  - `llm`（core）：`LlmConfigError`、`LlmProviderError`、`UnavailableLlmClient`；不 import AI SDK。
  - `agent`（core）：`context-builder` 增加 token 估算/预算；`ticket-agent` 在 `generate` 成功时写 `llm_call` 事件，默认 `contextMaxTokens=3000`。
  - `infra`（adapter）：`openai-compatible-llm-client.ts` 是唯一 import `ai` 与 `@ai-sdk/openai-compatible` 的文件；允许使用已批准 SDK；核心禁止 `@ai-sdk/*`（更新边界检查）。
  - `runtime`（core 应用服务）：`TicketRuntimeService`、`ticket-cli.ts`、错误类型；只依赖 ports/contracts/agent/approvals，不 import Nest/infra。
  - `api`（entry adapter）：NestJS controllers + DTO Zod 校验 + 错误映射；只注入 `TICKET_RUNTIME_SERVICE` token，不 import `infra`。
  - `app-runtime.ts`（composition factory）：构造 JSON stores、文档/检索器、LlmClient、工具注册表、TicketAgent、ApprovalService、TicketRuntimeService；`app.module.ts` 通过 provider factory 提供 `TICKET_RUNTIME_SERVICE`；`main.ts` 与 CLI 入口在创建前调用 `loadEnvFileIfPresent()`。
- **端口/schema**：`LlmClient` 契约不变（S3 后返回原始输出）；新增 `OpenAiCompatibleLlmConfig`；`TicketRuntimeService` 仅暴露应用方法；API DTO 用 Zod 校验。无迁移。
- **测试/评测**：适配器纯函数（prompt 渲染、JSON 提取、env 解析、usage 映射）用注入的 `generateText` 测试替代真实网络；API 用 Nest `Test.createTestingModule` + 内存/临时 JSON 存储 + FakeLlm；CLI 通过 `runTicketCli` 注入 FakeLlm runtime 测试。不调用真实模型网络；真实冒烟由用户配置 `.env` 后执行。新增短 ADR 0004。

### 2. 真实模型适配器

- `OpenAiCompatibleLlmClient`（`infra`）配置：`{ baseUrl, apiKey?, model, name?, taskModels?, inputCostPerMillion?, outputCostPerMillion?, generateTextImpl? }`。
- `createOpenAiCompatibleLlmClientFromEnv(env)`：
  - 读取 `LLM_PROVIDER`（空或 `openai-compatible` 允许，否则 `LlmConfigError`）、`LLM_BASE_URL`（必填）、`LLM_MODEL`（必填）、`LLM_API_KEY`（可选，不打印）；
  - `LLM_TRIAGE_MODEL` / `LLM_INVESTIGATE_MODEL` / `LLM_DIAGNOSE_MODEL` 可选按任务覆盖；
  - `LLM_INPUT_COST_PER_1M` / `LLM_OUTPUT_COST_PER_1M` 可选且必须同时为非负数字；无效则 `LlmConfigError`（只提变量名，不提值）。
- 调用：`createOpenAICompatible({ name, baseURL, ...(apiKey ? { apiKey } : {}) }).chatModel(modelId)` + `generateText({ model, prompt, temperature: 0, maxRetries: 0 })`。
- `buildLlmPrompt(request)`：若 `context.prompt.text` 是字符串，拼上固定 JSON 约束（只返回一个匹配 Output schema 的 JSON，不要 markdown/解释）；若上下文带 `repair`（`{attempt,maxAttempts,previousErrors,instruction}`）追加修复说明与错误列表；否则 JSON 序列化 context。
- `parseModelJsonOutput(text)`：依次尝试整段 JSON、```json 代码块、首个 `{`/`[` 到最后一个闭合符；解析成功返回对象/数组；失败返回原文本，让核心 `withValidation` 产生 schema 校验错误并进入既有修复链。
- 结果：`output` 为解析后的原始值或原文本；`model` 为按任务选择的模型；`usage`：`source='provider'`、从 `result.usage.inputTokens ?? promptTokens` / `outputTokens ?? completionTokens` 读取（无则 null）；若配置两边单价且 usage 非空则计算 `costUsd = input/1e6*inputPrice + output/1e6*outputPrice`（保留 8 位小数），否则 null；`latencyMs` 实测。异常包装为 `LlmProviderError`（不携带密钥）。
- `UnavailableLlmClient`（core `llm`）：`model='unconfigured'`，`generate` 抛出构造时捕获的/新的 `LlmConfigError`；用于 AppModule 在缺少 env 时仍能启动。

### 3. Token 预算与 `llm_call`

- `agent/context-builder.ts` 新增 `estimateTokenCount(text)`：CJK 字符约 1 token/字，其他字符约 4 字符/token（按连续 4 字符累计，余数算 1），确定性启发式，不宣称与真实 tokenizer 完全一致；`ContextBuildInput.maxTokens?: number`；默认 `maxChars=12000`、`maxTokens=null`（直接调用 builder 时兼容旧测试）；`TicketAgent` 默认传 `maxTokens=this.options.contextMaxTokens ?? 3000`。
- 预算循环改为同时检查 `text.length > maxChars || (maxTokens !== null && estimateTokenCount(text) > maxTokens)`；裁剪顺序、system 不可裁保持不变；`prompt.budget` 增加 `maxTokens`（number|null）与 `estimatedTokens`。
- `TicketAgent.generate` 成功后记录 `llm_call` 事件：payload `{ task, model: result.model, promptVersion: result.promptVersion, schemaVersion: result.schemaVersion, attempts: result.attempts.length, repaired: result.repaired, usage: result.usage, latencyMs: result.latencyMs }`；失败耗尽路径继续由 S3 记录 `structured_output`/`error`。顶层 RunTrace `usage` 继续累加（真实模型为 provider 数字），`latencyMs` 继续为总运行时间。

### 4. 运行时服务、API 与 CLI

- `runtime/ticket-runtime-service.ts`（纯 TS）依赖：`tickets: TicketStore`、`approvals: ApprovalStore`、`runs: RunStore`、`agent: TicketAgent`、`approvalService: ApprovalService`、`now`、`idFactory`；方法：
  - `createTicket(input)`：`TicketSchema` 校验；id 缺省 `T-<8 字符>`；channel 默认 `portal`；status `new`；notes `[]`；重复 id 抛 `RuntimeConflictError`；保存并返回；
  - `listTickets()`、`getTicket(id)`（找不到抛 `RuntimeNotFoundError`）；
  - `runTicket(id)`：先 `getTicket` 确保存在，再 `agent.runTicket`；
  - `getRun(runId)`：`runs.get` 找不到抛 `RuntimeNotFoundError`；
  - `getApproval(id)`、`decideApproval(id, input)`（委托 `ApprovalService.decide`）、`resumeRun(runId)`（委托 `agent.resume`）。
- API controllers（`server/src/api/`）：
  - `TicketsController`：`GET /tickets`、`GET /tickets/:id`、`POST /tickets`（201）、`POST /tickets/:id/run`（200）；
  - `ApprovalsController`：`GET /approvals/:id`、`POST /approvals/:id/decide`（200）；
  - `RunsController`：`GET /runs/:runId`、`POST /runs/:runId/resume`（200）；
  - DTO 用 Zod `safeParse`（失败抛 `BadRequestException` 含格式化 issues）；通过 `executeRuntimeCall` 将领域错误映射：`RuntimeNotFoundError`/`ApprovalServiceError NOT_FOUND`/`AgentResumeError APPROVAL_NOT_FOUND`→404；`RuntimeConflictError`/`ALREADY_DECIDED`/`RUN_NOT_PAUSED`/`APPROVAL_PENDING`→409；`INVALID_INPUT`→400；`LlmConfigError`→503；`LlmProviderError`→502；其余 500 通用消息（不泄露堆栈/密钥）。
- 组合根 `app-runtime.ts`：
  - `loadEnvFileIfPresent(envPath)` 使用 Node `process.loadEnvFile`（文件存在时）不打印内容；
  - `createDefaultTicketRuntimeService(options?)`：默认 runtimeDir/seedDir/docsDir；加载 docs chunks；retriever 选择：显式注入 > 若 `EMBEDDING_MODEL_PATH` 存在则 `HybridRetriever(Bm25Retriever, VectorIndex(chunks, LlamaGgufEmbeddingProvider))` > 否则 `Bm25Retriever`；LLM：显式注入 > `createOpenAiCompatibleLlmClientFromEnv`；允许 `allowUnconfiguredLlm`（AppModule 用）时捕获 `LlmConfigError` 改注入 `UnavailableLlmClient`；构建 TicketStore/ApprovalStore/RunStore/registry/TicketAgent/ApprovalService/TicketRuntimeService。
  - `AppModule` 异步 provider `TICKET_RUNTIME_SERVICE`（useFactory `createDefaultTicketRuntimeService({ allowUnconfiguredLlm: true })`），注册 `TicketsController/ApprovalsController/RunsController`；`main.ts` 加载环境文件后启动。
- CLI `runtime/ticket-cli.ts` + `cli/run-ticket.ts`：
  - `runTicketCli(argv, deps)` 解析参数：`--ticket`、`--message`、`--user`、`--device`、`--channel`、`--decision approve|reject`（默认 reject）、`--decided-by`（默认 `cli-operator`）、`--reason`、`--json`；二者必须选一个，否则抛用法错误；
  - 若有 `--message` 先 `createTicket`；运行后若 `outcome=awaiting_approval && pendingApprovalId`，调用 `decideApproval`（按 decision）再 `resumeRun`；输出 JSON 或可读摘要（ticket/run/state/outcome/approval 决策/步骤/事件计数/trace 路径提示）；不打印密钥；入口加载 `.env` 并处理错误退出码 1。
  - CLI 默认 `reject` 确保不自动批准写操作。

### 5. 测试与真实验收

- 适配器单测：env 校验（缺 baseUrl/model、不泄露 key、非法 pricing、未知 provider）、prompt 渲染含 repair、JSON 解析（纯 JSON / fence / 前后说明 / 非法返回原文）、注入 `generateTextImpl` 验证 output/usage/cost/model 按任务选择、provider 错误包装为 `LlmProviderError` 不含 key。
- 预算单测：`estimateTokenCount`、超 token 预算裁剪顺序、system/schema 不变、默认 agent maxTokens=3000、`llm_call` 事件与累计 usage。
- Runtime/API 测试：Nest 测试模块 + 临时 JSON 存储 + FakeLlm，覆盖三类工单（VPN 直接关闭、unlock/install 暂停→决定→恢复、拒绝无副作用）、GET runs/tickets、400/404/409 错误映射、默认 AppModule 健康检查 + 未配置模型时运行接口 503。
- CLI 测试：`runTicketCli` + FakeLlm runtime 覆盖三类工单与 `--json`/默认拒绝/用法错误。
- 真实模型冒烟：由用户配置 `.env` 后执行 `pnpm --dir server start` + API 或 `pnpm --dir server run:ticket -- --ticket T-2002`；本轮不读取或写入真实密钥，不编造真实模型数字。

## Risks / Trade-offs

- 适配器让模型以 JSON 文本输出而非 AI SDK 原生结构化输出 → 与 S3 核心校验/修复链一致且便于对输出做 Zod 校验；解析失败返回原文触发修复。后续可在 adapter 中用 AI SDK 的 JSON 模式增强，但校验仍在核心。
- token 估算为确定性启发式，不等于模型真实 tokenizer 计数 → 预算留有余量；RunTrace 中真实 usage 来自 provider 返回值，二者用途不同且不混用。
- API 无鉴权且默认可能监听所有网卡 → 仍是本地 MVP，README 提示仅本地使用；鉴权/多租户不在 MVP。
- 审批暂停仍是进程内状态（S5 再做跨进程恢复与幂等）；CLI 在一次进程内按 `--decision` 完成审批并恢复，保证可演示但不宣称崩溃恢复。
- 真实模型调用依赖用户环境与配额，本轮测试不触网；真实冒烟由用户配置 `.env` 后验收。

## Migration Plan

无持久化迁移；`TraceEventTypeSchema` 新增 `llm_call` 兼容旧 Trace；`.env.example` 补充可选任务模型与价格变量占位；未配置真实模型时应用可启动，运行接口返回 503 提示。

## Open Questions

无影响本 change 的未决问题；用户配置 `.env` 后的真实模型供应商差异通过 OpenAI 兼容适配器与可选任务模型变量覆盖。
