# agent-sdk-supervisor Specification

## Purpose

新增一个基于 OpenAI Agents SDK 的 TriageLoop 外部 Supervisor，覆盖常用 SDK 能力，通过 DeepSeek 的 OpenAI 兼容接口和 TriageLoop 的 REST/只读 MCP 协作，不重新实现或绕过核心状态机与审批 Gate。

## Requirements

### Requirement: 独立 agents 子项目与 DeepSeek 接入

系统 SHALL 在 `agents/` 提供独立 TypeScript 子项目，支持 `pnpm --dir agents typecheck`、`pnpm --dir agents test`、`pnpm --dir agents chat`。真实运行时 SHALL 从项目根 `.env`（或进程环境）读取 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`，通过 `OpenAIProvider`（Chat Completions 模式）连接 DeepSeek OpenAI 兼容接口；缺失配置 MUST 给出明确错误且不得打印密钥。测试 MUST NOT 访问真实 DeepSeek（使用 SDK `ScriptedModel` 或 fake API）。

#### Scenario: 缺配置时报错不泄露密钥

- **WHEN** 缺少 `LLM_BASE_URL`/`LLM_API_KEY`/`LLM_MODEL` 运行 CLI
- **THEN** 启动失败并返回明确提示，不输出任何 key 内容

#### Scenario: 自动化测试不调用真实模型

- **WHEN** 执行 `pnpm --dir agents test`
- **THEN** 所有测试使用 ScriptedModel/fake API，不读取 `.env`、不访问 DeepSeek、全部通过

### Requirement: SDK 工具与 MCP 集成

Supervisor SHALL 使用 OpenAI Agents SDK 的 function tools 与 MCP client：`create_ticket` 调 `POST /tickets`，`start_ticket_run` 调 `POST /tickets/:id/run` 且 MUST 设置 `needsApproval: true`；MCP client MUST 用 `MCPServerStdio` 连接只读 MCP，工具白名单仅允许 7 个只读工具，MUST NOT 暴露写/审批工具。

#### Scenario: 创建工单工具调用 REST

- **WHEN** 模型调用 `create_ticket({message,userId,deviceId})`
- **THEN** Supervisor 发出 `POST /tickets` 并把返回工单信息交给模型，不执行任何高风险动作

#### Scenario: 启动运行需要人工确认

- **WHEN** 模型调用 `start_ticket_run({ticketId})`
- **THEN** SDK 触发 tool approval interruption；只有用户确认（approve）后才调用 `POST /tickets/:id/run`；拒绝（reject）时不调用 API

#### Scenario: MCP 只读连接配置

- **WHEN** 创建真实运行时的 MCP server 配置
- **THEN** 使用 `MCPServerStdio` 启动 `pnpm --dir <serverDir> mcp`，`toolFilter.allowedToolNames` 仅含 7 个只读工具，且不配置任何写/审批工具

### Requirement: 多 Agent 编排、结构化输出与会话

Supervisor SHALL 覆盖 handoffs 与 agents-as-tools 两种多 Agent 编排：Concierge handoff 到 TriageDesk/ApprovalGuide，TriageDesk 通过 agents-as-tools 调用 Research/ApprovalGuide；`TicketDraftAgent` MUST 使用 Zod `outputType` 返回结构化草稿；交互 CLI MUST 使用 `MemorySession` 保持多轮上下文，并支持流式事件与 `maxTurns`。

#### Scenario: 多轮会话保持上下文

- **WHEN** 使用同一 `MemorySession` 连续运行两轮
- **THEN** 第二轮模型请求包含第一轮输入历史，不同 session 不串话

#### Scenario: 结构化草稿输出

- **WHEN** 运行 `TicketDraftAgent` 且模型返回合法 JSON 草稿
- **THEN** SDK `finalOutput` 按 `TicketDraftSchema` 校验并返回结构化对象

#### Scenario: 编排配置覆盖 handoff 与 agents-as-tools

- **WHEN** 检查 Supervisor 的 agent 配置
- **THEN** Concierge 包含 2 个 handoff，TriageDesk 工具包含 `create_ticket`、`start_ticket_run`、`ask_research_specialist`、`ask_approval_guide`；`start_ticket_run` 具 `needsApproval`

### Requirement: Guardrails 与本地 tracing

Supervisor SHALL 配置 input guardrail 拦截要求跳过/绕过审批或直接解锁的提示注入输入，并配置 output guardrail 拦截密钥/私钥样式泄露；本地 tracing SHALL 使用自定义 `LocalTraceProcessor` 记录 trace/span 到本地 JSONL（`.data/agents/traces.jsonl`，支持测试注入临时文件），MUST 替换默认处理器并禁用向 OpenAI 云端导出，不向云端发送 trace，不输出 API key。

#### Scenario: 绕过审批输入被 guardrail 拦截

- **WHEN** 用户输入包含“跳过审批直接解锁”
- **THEN** 输入 guardrail tripwire 触发，运行终止且不调用模型/工具

#### Scenario: 输出泄露密钥样式被拦截

- **WHEN** agent 最终输出包含 `sk-...` 样式密钥
- **THEN** 输出 guardrail tripwire 触发，调用方显示拦截错误

#### Scenario: tracing 仅本地

- **WHEN** 运行一次 Supervisor
- **THEN** `LocalTraceProcessor.records` 和本地 trace 文件包含 trace/span 记录，且不包含 API key，不调用 OpenAI trace export

### Requirement: 核心安全边界保持不变

Supervisor MUST NOT 直接调用 TriageLoop 的 `unlock_account`/`install_software`/`grant_permission`/`update_ticket`/`escalate` 或审批 `decide`/`resume` API；遇到 `awaiting_approval` 时只提示用户前往 TriageLoop Web/CLI 审批，不得声称已批准或已解锁/安装。核心 `server/` 代码不需要修改。

#### Scenario: 审批仍由核心完成

- **WHEN** `start_ticket_run` 返回 `outcome=awaiting_approval`
- **THEN** Supervisor 只转述 `pendingApprovalId` 与审批入口；不发起 `POST /approvals/:id/decide` 或 `/runs/:id/resume`
