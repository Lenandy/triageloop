# ADR 0009：外部 OpenAI Agents SDK Supervisor 与本地 Tracing

- **状态**：Accepted
- **日期**：2026-12-23
- **关联变更**：`add-openai-agents-supervisor`

## 背景

TriageLoop 已拥有自研核心（显式状态机、受限工具、审批 Gate、幂等快照、RunTrace、评测与只读 MCP）。为了展示主流 Agent SDK 使用能力，同时不破坏核心安全边界，本变更在独立子项目 `agents/` 中引入 OpenAI Agents SDK（TypeScript，`@openai/agents@^0.25.0`）作为外部 Supervisor，通过 DeepSeek 的 OpenAI 兼容 Chat Completions 接口运行。

## 决策

1. **独立子项目与依赖**
   - `agents/` 独立 `package.json`、`tsconfig.json`、`pnpm-lock.yaml`；依赖 `@openai/agents@^0.25.0`（用户批准，含 `openai` 等传递依赖）、`zod@^4.6.7`；devDependencies `typescript@^7.1.2`、`@types/node@^26.6.12`、`tsx@^4.23.16`。
   - 因 tsx 通过 esbuild 运行，`agents/pnpm-workspace.yaml` 设置 `allowBuilds: { esbuild: true }`。
   - 与 `server/` 无代码依赖、不修改核心；通过 REST 与只读 MCP 交互。

2. **DeepSeek 接入**
   - 复用根 `.env` 的 `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL`；另支持 `TRIAGELOOP_API_URL`（默认 `http://localhost:3000`）与 `AGENTS_TRACE_PATH`（默认 `.data/agents/traces.jsonl`）。
   - 运行期 `OpenAIProvider({ apiKey, baseURL, useResponses: false })` 强制 Chat Completions 以兼容 DeepSeek；`Runner` 配置 `modelProvider`、`workflowName`、`traceIncludeSensitiveData: false`。
   - 配置校验错误不包含 key；CLI 用 `process.loadEnvFile` 加载本地 `.env` 但不打印内容。

3. **覆盖的 SDK 能力（与项目相关）**
   - Agent + instructions + modelSettings、Runner/Results/maxTurns；
   - Function tools（Zod）：`create_ticket` → `POST /tickets`；`start_ticket_run` → `POST /tickets/:id/run`（`needsApproval: true`）；
   - MCP client：`MCPServerStdio` 启动 `pnpm --dir <serverDir> mcp`，`toolFilter.allowedToolNames` 仅 7 个只读工具；
   - Handoffs：`ConciergeAgent` → `TriageDeskAgent` / `ApprovalGuideAgent`；
   - Agents-as-tools：`TriageDeskAgent` 通过 `researchAgent.asTool`、`approvalGuideAgent.asTool` 调用专员；
   - Guardrails：input `approval-bypass-injection`（`runInParallel:false`）拦截跳过/绕过审批输入；output `secret-leak-guardrail` 拦截 `sk-...`/`LLM_API_KEY=`/私钥；
   - Structured output：`TicketDraftAgent` 使用 `outputType: Zod TicketDraftSchema`；
   - Human-in-the-loop：`start_ticket_run` 触发 tool approval interruption；`runSupervisorTurn` 通过 `state.approve/reject` 后恢复（最多 5 轮）；
   - Sessions：交互 CLI 使用 `MemorySession` 保持多轮上下文；
   - Streaming：`Runner.run(..., { stream: true })` 消费 `StreamedRunResult` 事件与 `output_text_delta`；
   - Testing：SDK `ScriptedModel`（`@openai/agents/testing`）与 fake API，不调用真实模型。

4. **本地 tracing（不上云）**
   - `LocalTraceProcessor implements TracingProcessor`：记录 trace/span 开始/结束到内存与本地 JSONL 文件；`configureLocalTracing` 用 `setTraceProcessors([processor])` 替换默认处理器并开启 tracing，因此不会导出到 OpenAI 平台，也不需要 OpenAI key。
   - `traceIncludeSensitiveData: false`；测试断言本地 trace 文件不包含 API key。

5. **安全边界**
   - Supervisor 仅调用 REST `POST /tickets`、`POST /tickets/:id/run` 与只读 MCP；绝不调用 TriageLoop 的解锁/安装/授权/更新工单或审批 `decide`/`resume`。遇到 `awaiting_approval` 只转述 `pendingApprovalId` 并引导用户到 Web/CLI 审批。
   - `start_ticket_run` 额外使用 SDK HITL 二次确认；即使确认，核心仍会在高风险动作前暂停等待人工审批。

6. **未纳入能力**：Realtime/Voice agents、Sandbox agents、OpenAI Hosted tools（web/file search、computer use）、图片/视频、云端 tracing 导出；均与当前本地 IT 工单场景无关或其依赖 OpenAI 托管能力/本地 shell 风险。

7. **验证**
   - `pnpm --dir agents typecheck`、`pnpm --dir agents test`（12 tests，node:test + ScriptedModel/fake API，不读 `.env`/不调用 DeepSeek）；
   - 真实 DeepSeek 小规模冒烟：`--draft` 输出结构化 `TicketDraft`；`--message` 流式运行触发 handoff → TriageDeskAgent → MCP 只读查询，并正确说明审批边界（不执行写操作）；
   - CI 增加 `agents` job（install --frozen-lockfile / typecheck / test）；根 README/ADR 已记录。

## 后果

- 仓库同时展示“自研可控 Agent 核心”和“主流 Agent SDK 编排能力”，两者通过 REST/MCP 解耦；核心安全边界不变。
- `agents/` 有独立依赖树与 lockfile，不污染 server；CI 免费（公开仓库）但运行时间增加约 10–20 秒。
- 本地 tracing 只保存在 `.data/agents/traces.jsonl`（ignored），不发送到云端；真实模型冒烟需用户本地 `.env` 与运行中的 TriageLoop API（仅工具调用需要）。
