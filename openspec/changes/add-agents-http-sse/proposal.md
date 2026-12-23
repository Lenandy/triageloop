# Proposal: add-agents-http-sse

## Why

`agents/` 已通过 OpenAI Agents SDK 的 `stream: true` 在 CLI 中实时消费 token 增量（`output_text_delta`），但外部客户端/Web 工作台无法直接使用。需要在不改自研核心 `server/`、不新增依赖的前提下，把 SDK streaming 封装为 HTTP SSE，并支持会话记忆、人工审批与静态 Web 打字机聊天面板。

## What Changes

- `agents/` 新增本地 HTTP SSE 服务（Node 内置 `node:http`，默认 `127.0.0.1:3100`）：
  - `GET /api/agents/health` 健康检查（公开）；
  - `POST /api/agents/chat/stream`：`{message, sessionId?}` → SSE 事件 `session` / `agent` / `token` / `tool` / `handoff` / `approval_required` / `approval_resolved` / `done` / `error`；复用现有 `runSupervisorTurn`（stream=true、`onTextDelta`、`onEvent`）、Agent 编排、MCP 只读、REST tools、guardrails、本地 tracing；
  - `POST /api/agents/approvals/:approvalId`：`{decision: 'approve'|'reject'}` 处理 `start_ticket_run` 等工具审批中断；SSE 连接保持等待（可配置超时后默认拒绝）；未知/过期返回 404；
  - 可选 `AGENTS_HTTP_TOKEN` Bearer 认证（摘要恒定时间比较，不打印 token；健康检查公开）；请求体大小限制、`maxTurns`、SSE 心跳、客户端断开清理/取消待审批、超时；
  - 内存 Session（`MemorySession` + TTL/最大数量、同 session 串行锁，防止并发 turn 交错；不持久化）。
- `agents/` 配置与入口：`loadHttpConfig`（`AGENTS_HTTP_HOST/PORT/TOKEN`、`AGENTS_SESSION_TTL_MS`、`AGENTS_MAX_SESSIONS`、`AGENTS_APPROVAL_TIMEOUT_MS`、`AGENTS_HTTP_BODY_LIMIT_BYTES`、`AGENTS_HTTP_HEARTBEAT_MS`）；`agents/src/http-cli.ts` 与 `package.json` 的 `serve` 脚本（运行期加载根 `.env`，优雅关闭 runtime/MCP）。
- `web/` 新增“Supervisor（SDK 流式）”聊天面板：fetch POST 读取 SSE（非 EventSource），打字机式追加 token、显示 agent/handoff/tool 状态、审批卡片（批准/拒绝按钮调用 agents 审批端点）、错误/停止/新会话；`vite.config.ts` 增加 `/api/agents` 代理到 `http://localhost:3100`。
- 测试：`agents/test/http-sse.test.ts`（ScriptedModel/fake API、无真实模型/网络）：SSE token 拼接/done、session 多轮记忆、并发同 session 串行、认证 401、健康检查公开、400/413、审批 approve/reject/404/超时、guardrail error 事件、断开清理、不泄露 key；现有测试保持通过。
- 文档：README 增加启动/curl/Web 用法、事件契约、审批/认证/限制说明；ADR 0014；OCR/理解关/HANDOFF 记录。

**不做**：修改自研核心 `server/` 的 REST/SSE/状态机；把 token 写入 RunTrace/磁盘；持久化 session 或跨重启恢复流；云端 tracing；MCP 写操作；生产级反向代理/登录 UI（`AGENTS_HTTP_TOKEN` 提供基础 Bearer，Web dev 默认本地无 token；对外部署需反代注入）。
