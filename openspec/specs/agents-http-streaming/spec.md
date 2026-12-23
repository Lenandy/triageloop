# agents-http-streaming Specification

## Purpose

为外部 Supervisor 提供本地 HTTP SSE 流式接口、可交互的工具审批与 Web 工作台打字机聊天体验，复用 OpenAI Agents SDK streaming 与现有只读/审批安全边界，不修改自研核心。

## Requirements

### Requirement: HTTP SSE 聊天流式接口

`agents/` SHALL 提供 `POST /api/agents/chat/stream`，接收 JSON `{message, sessionId?}` 并返回 `text/event-stream`。响应 MUST 依次产生 `session` 事件与 `token`（来自 SDK `output_text_delta`）事件，并在结束时产生 `done`（含 `sessionId`/`turnId`/`finalOutput`/`approvals`）或 `error`（安全 `code`/`message`）；MAY 产生 `agent`/`tool`/`handoff` 事件（tool 仅 phase/name/callId，不含完整输出）。服务 MUST 复用 `runSupervisorTurn` 的 streaming、guardrails、本地 tracing 与现有 REST/只读 MCP 能力，MUST NOT 修改核心 `server/`。

#### Scenario: token 流式与完成事件

- **WHEN** 客户端 POST `{message:"你好"}` 到 `/api/agents/chat/stream`
- **THEN** 首事件为 `session`，随后 `token` 增量拼接为最终回复，最终收到 `done` 且 HTTP 状态 200、Content-Type 为 `text/event-stream`

#### Scenario: guardrail 安全错误事件

- **WHEN** 输入包含“跳过审批直接解锁”
- **THEN** 不调用模型，SSE 返回 `error` 事件且 `code=guardrail_blocked`，消息不包含密钥或堆栈

#### Scenario: 非法请求前置错误

- **WHEN** 请求体不是合法 JSON、缺少 message、sessionId 非法或超过 body 限制
- **THEN** 在 SSE 建立前返回 400 或 413 JSON 错误，不启动运行

### Requirement: 会话记忆、并发与配置

系统 SHALL 在内存中按 `sessionId` 维护 `MemorySession`（无 sessionId 时生成新 ID），支持多轮历史；同一 sessionId 的并发 turn MUST 串行执行，不同 session 可并行；session 数/TTL MUST 可配置并在超限/过期时清理或拒绝。`AGENTS_HTTP_TOKEN` 配置后业务端点 MUST 要求 `Authorization: Bearer`（摘要恒定时间比较，401 不泄露 token），`GET /api/agents/health` 保持公开。服务 MUST 支持 body 大小限制、SSE 心跳、客户端断开清理与待审批取消，且不读取/输出 `.env` 内容、不向云端发送 trace。

#### Scenario: 多轮会话保持上下文

- **WHEN** 同一 sessionId 连续发送两轮消息
- **THEN** 第二轮模型请求包含第一轮历史，返回的 sessionId 保持一致；不同 session 不串话

#### Scenario: 同 session 并发串行

- **WHEN** 同一 sessionId 同时发起两个流式请求
- **THEN** 第二个请求等待第一个 turn 完成后再执行，不交叉写入 MemorySession

#### Scenario: 认证与健康检查

- **WHEN** 配置 `AGENTS_HTTP_TOKEN` 后无/错 token 请求聊天接口或正确 token 请求
- **THEN** 无/错 token 返回 401；正确 token 正常；`GET /api/agents/health` 始终返回 200

### Requirement: SSE 工具审批

`agents/` SHALL 提供 `POST /api/agents/approvals/:approvalId`（JSON `{decision:"approve"|"reject"}`）。当 SDK 触发 tool approval interruption（如 `start_ticket_run`）时，SSE MUST 发出 `approval_required`（含 `approvalId`、`toolName`、`arguments`）并等待决定；收到 approve 后 MUST 继续执行工具并产生 `approval_resolved`，收到 reject 后 MUST 不调用对应 REST API；超时、客户端断开或未知/已处理 ID MUST 默认拒绝/返回 404，MUST NOT 自动批准。审批决定 MUST 仍受核心高风险审批 Gate 约束。

#### Scenario: 批准后继续执行

- **WHEN** 模型调用 `start_ticket_run` 触发审批，客户端 POST `{decision:"approve"}`
- **THEN** 收到 `approval_required` 后 SSE 继续并产生 `approval_resolved`+`token`+`done`；fake API 记录 `POST /tickets/:id/run`；`done.approvals` 标记 approved

#### Scenario: 拒绝不执行工具

- **WHEN** 客户端 POST `{decision:"reject"}`
- **THEN** fake API 不被调用；SSE 继续生成模型回复并 `done.approvals` 标记 rejected；核心高风险审批仍由核心 Web/CLI 完成

#### Scenario: 未知/过期审批与超时

- **WHEN** POST 未知 approvalId 或等待超过 `AGENTS_APPROVAL_TIMEOUT_MS`
- **THEN** POST 返回 404；超时后审批按拒绝处理并清理注册表

### Requirement: Web 工作台流式聊天面板

`web/` SHALL 增加 Supervisor 聊天面板：通过 fetch POST 读取 SSE（因 EventSource 不支持 POST/自定义 body），以打字机方式增量展示 token，显示 agent/handoff/tool 状态；收到 `approval_required` 时显示工具/参数与批准/拒绝按钮，调用 agents 审批端点并反馈结果；支持停止、错误显示与“新会话”重置；`vite.config.ts` MUST 代理 `/api/agents` 到 agents 服务（默认 `http://localhost:3100`）。UI MUST NOT 依赖新增第三方依赖。

#### Scenario: 打字机与审批按钮

- **WHEN** 用户在面板发送消息并流式返回 token
- **THEN** 助手消息内容随 token 逐段追加；若收到审批请求显示批准/拒绝按钮，点击后 POST 审批并更新状态，随后继续显示 token/完成内容

#### Scenario: 停止与新会话

- **WHEN** 用户点击停止或新会话
- **THEN** 停止中止正在进行的 fetch 流并恢复可输入；新会话清空本地面板与 sessionId

### Requirement: 自动化验证与安全边界

新增能力 SHALL 由离线测试覆盖（SDK `ScriptedModel`/fake API，不访问真实 DeepSeek/网络），CI `agents` job MUST 运行 typecheck 与全部测试（含 SSE/HITL/会话/认证/断开测试）；`web` typecheck/build 通过；文档 MUST 说明启动命令、curl/Web 用法、事件契约、审批/认证配置与限制（session/审批内存态、不自动批准、不写 token 到 Trace、本地 tracing）。

#### Scenario: CI 不调用真实模型

- **WHEN** 执行 `pnpm --dir agents typecheck` 与 `pnpm --dir agents test`
- **THEN** 所有 HTTP/SSE/审批/会话测试使用 ScriptedModel/fake API，无 `.env`/真实网络，全部通过

#### Scenario: 核心安全边界不变

- **WHEN** 通过 SSE 使用 `start_ticket_run` 或只读调查
- **THEN** SDK 仍不暴露解锁/安装/授权/更新/审批 decide/resume 工具；高风险动作仍等待核心人工审批；token 流不写入本地 Trace JSONL
