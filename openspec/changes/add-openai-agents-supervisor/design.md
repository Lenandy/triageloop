# Design: add-openai-agents-supervisor

## Context

TriageLoop 自研核心已稳定；按用户决定保留核心，外部引入 OpenAI Agents SDK TypeScript (`@openai/agents@^0.25.0`, `OpenAIProvider`/`OpenAIChatCompletionsModel`, Zod v4) 作为 Supervisor 展示主流 SDK 常用能力。DeepSeek 兼容 OpenAI Chat Completions API，使用自定义 `baseURL=https://api.deepseek.com/v1` 与 `.env` 现有 `LLM_*` 配置；不读取 `.env` 于代码审查/CI，仅 CLI 运行期加载。

## Goals / Non-Goals

**Goals**：独立 `agents/` 子项目，覆盖 SDK 常用且相关能力（Agent、function tools、MCP、handoffs、agents-as-tools、guardrails、structured output、HITL、sessions、streaming、本地 tracing、ScriptedModel 测试）；不修改 core；本地 tracing 不上云；CI 可无 key 运行。

**Non-Goals**：Realtime/Voice、Sandbox agents、OpenAI Hosted tools、image/video、云端 trace、写操作/审批暴露给 SDK、将核心改写为 SDK 实现。

## Decisions

1. **目录与依赖**：新增 `agents/`（package.json、tsconfig、pnpm-lock.yaml、pnpm-workspace.yaml allowBuilds esbuild）。dependencies `@openai/agents@^0.25.0`、`zod@^4.6.7`；devDependencies `typescript@^7.1.2`、`@types/node@^26.6.12`、`tsx@^4.23.16`。package scripts：`chat`(tsx src/cli.ts；`start` 被 pnpm 保留，故使用 `chat`), `typecheck`(tsc --noEmit), `test`(node --import tsx --test test/supervisor.test.ts)。
2. **配置**：`agents/src/config.ts` 从 env 读 `LLM_BASE_URL`/`LLM_API_KEY`/`LLM_MODEL`、`TRIAGELOOP_API_URL`（默认 `http://localhost:3000`）、`AGENTS_TRACE_PATH`（默认 `.data/agents/traces.jsonl`）；CLI 在项目根调用 `process.loadEnvFile` 加载存在的 `.env`，不打印内容。错误提示不包含 key。
3. **模型接入**：`new OpenAIProvider({ apiKey, baseURL, useResponses: false })`（强制 Chat Completions；DeepSeek 兼容），`new Runner({ modelProvider: provider, workflowName, tracingDisabled: false, traceIncludeSensitiveData: false })`；agents 的 `model` 为 `config.model`（默认 `deepseek-chat`）。测试注入 `ScriptedModel` 和 fake API/fetch，不创建真实 provider/MCP 进程。
4. **工具与 MCP**：
   - `agents/src/api.ts`：`TriageLoopApiClient`（native fetch，POST `/tickets`、POST `/tickets/:id/run`；错误包含 status/message，无密钥）。
   - `agents/src/tools.ts`：`create_ticket`、`start_ticket_run`（`needsApproval: true`）使用 Zod `parameters`；`createTriageLoopMcpServer` 用 `MCPServerStdio` 启动 `pnpm --dir <serverDir> mcp`，`cwd=projectRoot`，`cacheToolsList: true`，`toolFilter: { allowedToolNames: [7 readonly names] }`。
5. **Agents/编排**：
   - `ConciergeAgent`（入口，handoffs `[TriageDeskAgent, ApprovalGuideAgent]`）；
   - `TriageDeskAgent`（function tools + `researchAgent.asTool`、`approvalGuideAgent.asTool` 作为 agents-as-tools）；
   - `ResearchAgent`（`mcpServers:[mcp]`，只读调查）；
   - `ApprovalGuideAgent`（解释审批 Gate，无工具）；
   - `TicketDraftAgent`（`outputType: TicketDraftSchema` Zod，用于 `--draft` 模式）；
   - 所有文本 agent 配置 input/output guardrail；核心安全边界：无任何直接写/审批工具。
6. **HITL/流式/CLI**：`runSupervisorTurn` 使用 `Runner.run`，当 `result.interruptions` 非空时调用 confirm 回调决定；approve 调 `result.state.approve(item)`、reject 调 `result.state.reject(item,{message})`，然后以 `result.state` 继续 `run`；最多 5 轮中断保护。流式模式消费 `StreamedRunResult` 的 `RunStreamEvent`，文本增量 `output_text_delta` 输出。CLI 支持交互多轮（`MemorySession`）、`--message`、`--draft`、`--no-stream`、`--auto-approve-tools`、`--help`；中断默认交互询问 y/N（无 TTY 默认拒绝）；捕获 guardrail tripwire 并显示拒绝。
7. **Guardrails**：`approvalBypassInputGuardrail`（`runInParallel:false`；正则匹配跳过/绕过审批、直接解锁、skip/bypass approval）；`secretLeakOutputGuardrail`（匹配 `sk-...`、`LLM_API_KEY=`、私钥头）。
8. **本地 tracing**：`LocalTraceProcessor implements TracingProcessor`，记录 trace/span 开始/结束到内存与 JSONL 文件；`configureLocalTracing` 用 `setTraceProcessors([processor])` 替换默认处理器并启用 tracing，确保不向 OpenAI 云端导出；`traceIncludeSensitiveData:false`。不读取/输出 key。
9. **测试（node:test + tsx）**：`agents/test/supervisor.test.ts`：
   - config/tools/api：缺失配置错误不含 key；fake API 创建/启动调用；
   - guardrails：正则与 SDK tripwire；
   - runtime：ScriptedModel 模拟 function tool 调用（create_ticket / start_ticket_run HITL approve+reject）、agents-as-tools / handoff 名称配置、structured output（TicketDraftSchema）、MemorySession 多轮、streaming 事件、本地 tracing JSONL；
   - 不测试真实 DeepSeek/MCP spawn（CI 无 server 依赖），MCP 配置做单测；真实 CLI smoke 在本地手动做。
10. **CI**：`.github/workflows/ci.yml` 增加 `agents` job：pnpm 12.5.1 + Node 26 + `pnpm --dir agents install --frozen-lockfile` + typecheck + test；不读 `.env`。README/ADR 0009 记录运行方式、DeepSeek 配置、SDK 能力覆盖与跳过项、本地 tracing。

## Risks / Trade-offs

- DeepSeek Chat Completions 对 `outputType`/strict tool schema/streaming 的兼容性需真实 smoke 验证；如不支持 strict tool 或 JSON schema 输出，调整 OpenAIProvider 选项或降级 schema（保持测试通过）。
- SDK 0.25 API 较新（ScriptedModel/testing 模块），测试写法需按实际类型调整。
- `agents/` 依赖树较大但隔离在子包，不进 server；公开仓库免费 CI 不受分钟限制。
- 不暴露写操作意味着 SDK 只能查/创建/启动（且启动需确认），审批仍需用户在核心工作台完成，这是安全取舍。

## Migration Plan

无核心改动/数据迁移；新增子包与文档。回滚移除 `agents/`、CI job、README/ADR 段落，恢复 workflow。

## Open Questions

无。
