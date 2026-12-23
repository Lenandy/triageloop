# ADR 0014：Agents HTTP SSE 流式服务与 Web 聊天面板

- **状态**：Accepted
- **日期**：2026-12-23
- **关联变更**：`add-agents-http-sse`

## 背景

`agents/` 已通过 OpenAI Agents SDK `stream: true` 在 CLI 消费 `output_text_delta`，但外部客户端无法直接使用；同时 Web 工作台只有核心 RunTrace 的 EventSource SSE（`server/`），没有自然语言 token 流式聊天与工具审批 UI。目标是在**不修改自研核心 `server/`、不新增第三方依赖**的前提下，把 SDK streaming 暴露为本地 HTTP SSE，并提供 Web 打字机面板与审批按钮。

## 决策

1. **agents HTTP 服务（Node 内置 `node:http`）**
   - `agents/src/http-config.ts`：`AGENTS_HTTP_HOST`(默认 `127.0.0.1`)、`AGENTS_HTTP_PORT`(3100)、`AGENTS_HTTP_TOKEN`(可选)、`AGENTS_SESSION_TTL_MS`(30m)、`AGENTS_MAX_SESSIONS`(100)、`AGENTS_APPROVAL_TIMEOUT_MS`(60s)、`AGENTS_HTTP_BODY_LIMIT_BYTES`(64KB)、`AGENTS_HTTP_HEARTBEAT_MS`(15s)；非法值明确报错不含 token。
   - `agents/src/http-server.ts`：`createSupervisorHttpServer` 提供 `listen()`/`close()`；默认 `agent` 为 Concierge；请求：
     - `GET /api/agents/health` 公开；
     - `POST /api/agents/chat/stream`：SSE 前完成认证/JSON/Zod 校验（message 1..4000、sessionId 正则），错误 400/413 JSON；After headers 后发 `session`，调用 `runSupervisorTurn`（`stream:true`、`session`、`maxTurns:12`、`autoApproveTools:false`）；
     - `POST /api/agents/approvals/:id`：`{decision:'approve'|'reject'}`，未知/过期 404，结果 200；
     - 未知路径 404；未预期错误 500 通用文案。
   - SSE 事件：`session`、`agent`、`token`（`onTextDelta`）、`tool {phase,name,callId?}`（从 `run_item_stream_event` 的 `item.rawItem.name/callId` 提取，并按 callId 映射 output 事件；不输出 raw output）、`handoff {phase}`、`approval_required {approvalId,sessionId,turnId,toolName,arguments}`、`approval_resolved {approvalId,approved}`、`done {sessionId,turnId,finalOutput,approvals}`、`error {code,message}`（`guardrail_blocked`/`output_blocked`/`run_failed`）。15s `: ping` 心跳；`res.on('close')` 取消本连接 pending approvals 并清理。
   - 认证：`AGENTS_HTTP_TOKEN` 设置后除 health 外要求 `Authorization: Bearer`；SHA-256 摘要 + `timingSafeEqual`，错误不回显 token。
2. **会话与审批**
   - `agents/src/sessions.ts`：`SessionStore` 按 sessionId 保存 `MemorySession`；sessionId 校验 `^[A-Za-z0-9._-]{1,64}$`（无则 `sess-<uuid>`）；TTL/最大数清理 inactive 条目；同 session Promise tail 串行，不同 session 并行；超限抛 `SessionLimitError`（in-flight 时 SSE `error`/服务层 503）。
   - `agents/src/pending-approvals.ts`：`ApprovalRegistry` 生成 `apr-<uuid>`，`decision: Promise<boolean>`；超时/断开/`cancelAll` resolve false 并删除；`decide` 原子删除并 resolve；`start_ticket_run` 批准后才调用核心 REST，仍受核心高风险审批 Gate 约束；不自动批准。
   - `agents/src/http-cli.ts` + `package.json` `serve`：运行期加载根 `.env`、`createTriageLoopRuntime`、监听地址打印（不打印 token）、SIGINT/SIGTERM 关闭 server+runtime。测试脚本改为显式包含 `supervisor.test.ts` 与 `http-sse.test.ts`。
3. **Web UI（无新依赖）**
   - `web/src/lib/agentsSse.ts`：`fetch('/api/agents/chat/stream', {POST, signal})` 读取 body reader，TextDecoder + 按 `\n\n` 解析 SSE（支持 `\r\n`、忽略注释/心跳、多行 data、JSON 解析），分派到 handlers；`decideSupervisorApproval` POST `/api/agents/approvals/:id`；错误统一中文提示。
   - `web/src/components/SupervisorChat.tsx`：消息列表、`token` 增量追加（打字机光标）、agent/handoff/tool 小字状态、审批卡片（批准/拒绝 -> submitting -> approved/rejected/error）、停止（AbortController）、新会话（清空本地面板/sessionId）、错误提示、自动滚动；挂载于 `App.tsx` 右侧栏顶部。
   - `web/vite.config.ts` 增加 `/api/agents` 代理到 `http://localhost:3100`；生产环境需同源反代；未启用 CORS。
4. **安全与边界**
   - 不改 `server/`；token 不写入 RunTrace/本地 tracing JSONL；本地 tracing 继续仅写本地文件；SSE error 不包含堆栈/上游敏感内容；body 限制、session 上限/TTL、审批超时、断开取消；默认绑定 loopback。
   - Web 面板不发送 `AGENTS_HTTP_TOKEN`（避免把 token 嵌入前端）；启用该 token 时需由同源代理注入 Authorization 或使用 curl/客户端。
   - 客户端断开时若 SDK run 不支持 abort signal，后台 run 可能继续到结束，但已取消审批且不再写 SSE；后续可把 signal 透传到 `runSupervisorTurn`。
5. **测试**
   - `agents/test/http-sse.test.ts`（node:test + ScriptedModel/fake API + 临时端口）：token/done/session、多轮记忆与 session 隔离、同 session 并发串行、Bearer/health、非法 JSON/缺字段/非法 sessionId/body 413、guardrail error、approval approve 调核心 API、reject 不调 API、未知审批 404、审批超时默认拒绝、客户端断开取消 pending（随后 POST 404）。
   - `web` 无测试运行器，通过 `typecheck`/`build` 验证；CI `agents` job 自动运行两套测试、不访问真实模型/`.env`。
6. **真实冒烟**：实现后启动 `pnpm --dir agents serve`（程序加载 `.env`，助手不读取/输出 key），用 Node 脚本/curl 验证真实 DeepSeek token 增量与 done（可选，不强制工具审批）；结束后关闭进程；CI 不执行。

## 后果

- Web 工作台可直接展示 Supervisor 的 token 级打字机输出与工具审批交互，同时核心工单工作台/审批 Gate/RunTrace 保持不变。
- 会话与审批是内存态：重启丢失、跨实例不共享；连接断开/超时默认拒绝工具；本地单实例场景足够。
- HTTP 服务默认 loopback + 可选 Bearer；共享部署需反代与 Authorization 注入，文档已说明。
- 若未来需要核心 `server/` 自身输出 token 级 SSE 或 Web 登录/多租户 session，可在此基础上继续扩展。
