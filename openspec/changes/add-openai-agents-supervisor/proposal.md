# Proposal: add-openai-agents-supervisor

## Why

TriageLoop 的自研核心（状态机、工具、审批 Gate、持久化、RunTrace、评测）已经完整，但只具备自研 Agent runtime。新增一个外部 Supervisor 子项目，使用主流 OpenAI Agents SDK（TypeScript）并接入 DeepSeek 的 OpenAI 兼容接口，可以同时展示自研核心能力和主流 Agent SDK 使用能力；同时保持核心安全边界不变。

## What Changes

- 新增独立子项目 `agents/`（独立 `package.json`/lockfile，类似 `web/`），依赖用户批准的 `@openai/agents@^0.25.0`（含 `openai` 依赖）、`zod@^4.6.7`，以及开发依赖 `typescript`/`@types/node`/`tsx`。
- 使用 `OpenAIProvider`（自定义 `baseURL=https://api.deepseek.com/v1`、DeepSeek key、`useResponses: false`）接入 DeepSeek `deepseek-chat`。
- 通过 OpenSpec 流程尽可能覆盖 OpenAI Agents SDK 常用且与项目相关的能力：
  - Agent/instructions/model；
  - Function tools（Zod 参数）：`create_ticket`、`start_ticket_run`（HITL 确认）；
  - MCP client 集成：连接已有只读 MCP server（7 个只读工具，白名单过滤）；
  - Handoffs（Concierge → TriageDesk / ApprovalGuide）与 agents-as-tools（TriageDesk 调 Research / ApprovalGuide）；
  - Input/output guardrails（提示注入/绕过审批 tripwire、密钥泄露 tripwire）；
  - Structured output（`TicketDraftAgent`，Zod `outputType`）；
  - Human-in-the-loop：`start_ticket_run` 工具审批中断（approve/reject 后恢复）；
  - Sessions（`MemorySession` 多轮上下文）；
  - Streaming（CLI 流式消费 SDK 事件与文本增量为项目内可选；测试用 ScriptedModel）；
  - Results/错误/maxTurns 处理；
  - 本地 tracing：自定义 `LocalTraceProcessor` 写本地 JSONL，替换默认处理器、禁用向 OpenAI 云端导出；
  - 使用 SDK `testing` 的 `ScriptedModel` 做无需真实 key 的单元/集成测试。
- 接入范围严格限于 TriageLoop 已有的 REST 与只读 MCP；不通过 SDK 暴露 TriageLoop 的高风险动作或审批决定（审批仍由核心 Web/CLI Gate 完成）。
- 新增 README 章节、ADR 0009、CI 的 `agents` job（安装、typecheck、test），不调用真实模型。

**本 change 不做**：Realtime/Voice agents、Sandbox agents、OpenAI Hosted tools（web/file search、computer use）、图片/视频、云端 tracing 导出、修改核心审批/状态机逻辑、把 MCP 改成写操作。
