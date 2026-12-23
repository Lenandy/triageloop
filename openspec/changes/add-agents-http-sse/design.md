# Design: add-agents-http-sse

## Context

`agents/` 使用 `@openai/agents@0.25.0` + `OpenAIProvider({useResponses:false})`，`runSupervisorTurn` 已支持 `stream:true`、`onTextDelta`（解析 `raw_model_stream_event.data.type==='output_text_delta'`）、`onEvent`、`confirmTool`（HITL）。SDK `StreamedRunResult` 事件包含 `agent_updated_stream_event`、`run_item_stream_event`（`tool_called`/`tool_output`/`handoff_*`/`tool_approval_requested`）与 raw model 事件。Web 工作台是独立 React/Vite 静态应用，现有 `server/` SSE 仅推 RunTrace；本次不修改核心，只在 `agents/` 增加 Node HTTP SSE 与在 `web/` 增加聊天面板。

## Goals / Non-Goals

**Goals**：本地 `node:http` HTTP SSE 聊天流；token/agent/tool/handoff/approval/done/error 事件；MemorySession 多轮 + 同 session 串行；可选 Bearer 认证；审批 POST（approve/reject/超时/断开清理）；Web 打字机面板 + 审批按钮；离线测试与 CI；真实 DeepSeek SSE 小规模冒烟可选；本地 tracing 不上云。

**Non-Goals**：改 `server/` REST/SSE/核心；持久化 session/审批/token 流；EventSource GET 兼容；生产登录/反向代理；多租户 session（复用 agents 自身的 `TRIAGELOOP_API_TOKEN` 调核心即可）；把 token 写入 RunTrace；新增第三方依赖。

## Decisions

1. **运行时与模块**
   - `agents/src/http-config.ts`：`DEFAULT_HTTP_CONFIG` 与 `loadHttpConfig(env)`：`AGENTS_HTTP_HOST`(127.0.0.1)、`AGENTS_HTTP_PORT`(3100，0..65535)、`AGENTS_HTTP_TOKEN`(可选)、`AGENTS_SESSION_TTL_MS`(1800000)、`AGENTS_MAX_SESSIONS`(100)、`AGENTS_APPROVAL_TIMEOUT_MS`(60000)、`AGENTS_HTTP_BODY_LIMIT_BYTES`(65536)、`AGENTS_HTTP_HEARTBEAT_MS`(15000)；非法整数抛清楚错误且不含 token。
   - `agents/src/sessions.ts`：`SessionStore`（Map<sessionId, {session: MemorySession, lastUsedAt, active, tail}>）；sessionId 校验 `^[A-Za-z0-9._-]{1,64}$`（非法抛 `InvalidSessionIdError`），无则生成 `sess-<uuid>`；过期/超限清理 inactive 条目；同 session 用 Promise tail 串行（gate 在 finally resolve；异常不阻塞后续）；不同 session 并行；内存态。
   - `agents/src/pending-approvals.ts`：`ApprovalRegistry`：`request({sessionId, toolName, arguments, timeoutMs})` 生成 `apr-<uuid>`，返回 `{id, decision: Promise<boolean>, cancel}`；内部 setTimeout 超时 resolve(false) 并删除；`decide(id, 'approve'|'reject')` 原子 resolve + 删除，返回 `'resolved'|'not_found'`；`cancelAll()` 服务关闭清理；timer.unref。
   - `agents/src/http-server.ts`：`createSupervisorHttpServer({runtime, config?, agent?, now?})`；Node `http.createServer` 手动路由：
     - `GET /api/agents/health` 公开 JSON；
     - `POST /api/agents/chat/stream`；
     - `POST /api/agents/approvals/:id`；
     - 其余 404 JSON；非预期错误 500 通用文案。
   - `agents/src/http-cli.ts`：加载根 `.env`、`loadAgentsConfig`/`loadHttpConfig`、`createTriageLoopRuntime`、`createSupervisorHttpServer`，启动打印监听地址（不打印 token），SIGINT/SIGTERM 关闭 server + runtime；`agents/package.json` `"serve": "tsx src/http-cli.ts"`，测试脚本显式包含两个 test 文件。
2. **SSE 处理**
   - `POST /api/agents/chat/stream` 在 SSE 建立前完成认证、body 限制读取、JSON 解析与 Zod 校验（`message: 1..4000`、`sessionId` 可选字符串）；失败返回 400/413 JSON。
   - SSE headers + `flushHeaders`；每 `heartbeatMs` 写 `: ping\n\n`（unref）；写事件用 `event: <name>\ndata: <json>\n\n`；若连接已结束则忽略。
   - 在 `sessions.run(sessionId, async ({sessionId, session}) => ...)` 内发 `session`，再调 `runSupervisorTurn`：
     - `stream:true`, `session`, `maxTurns:12`, `autoApproveTools:false`；
     - `onTextDelta` → `token {delta}`；
     - `onEvent`：`agent_updated_stream_event` → `agent {agent}`；`run_item_stream_event`：`handoff_requested/occurred` → `handoff {phase}`；`tool_called/tool_output` → `tool {phase,name,callId?}`（从 item.rawItem.name/callId 提取，tool_output callId 映射回 name；不传 raw output）；`tool_approval_requested` 忽略（由 confirmTool 发 `approval_required` 避免重复）；
     - `confirmTool`：若连接关闭返回 false；否则 `approvals.request` → 发 `approval_required` → await decision → 发 `approval_resolved {approved}` → 返回 boolean；连接关闭时取消挂起审批（resolve false）；
     - 成功写 `done {sessionId, turnId, finalOutput, approvals}`；异常映射：`InputGuardrailTripwireTriggered` → `guardrail_blocked` 安全中文 `token 流`所需消息；`OutputGuardrailTripwireTriggered` → `output_blocked`；其他 → `run_failed` 通用消息（不回显堆栈/上游敏感内容）。
   - `res.on('close')` 标记 closed、清心跳、取消本连接 pending approvals；finally 清理 listener/registry 并 end。`server.close()` 取消全部 pending 并 `closeAllConnections` 以便测试/退出。
   - 不修改 RunTrace/trace 文件；token 只经 SSE 发；`LocalTraceProcessor` 继续写本地 JSONL。
3. **审批 API**
   - `POST /api/agents/approvals/:approvalId` 需认证（配置 token 时）；body Zod `{decision: z.enum(['approve','reject'])}`（reason 可选忽略）；`registry.decide` 返回 not_found → 404；成功 → 200 `{approvalId, decision}`。审批只是 SDK 工具调用二次确认，核心高风险动作仍需核心 Web/CLI 人工审批。
4. **Web UI**
   - `web/src/lib/agentsSse.ts`：`streamSupervisorChat({message, sessionId?, signal}, handlers)` 使用 `fetch('/api/agents/chat/stream', {method:'POST', headers:{Accept:'text/event-stream','Content-Type':'application/json'}, body, signal})` 读取 `response.body.getReader()`，TextDecoder 解码 + 按 `\n\n` 解析 SSE（注释/心跳忽略，`data:` 多行拼接，JSON 解析），回调 session/agent/token/tool/handoff/approval_required/approval_resolved/done/error；非 2xx/网络错误抛友好中文错误；`decideSupervisorApproval(id, decision)` POST 审批端点。
   - `web/src/components/SupervisorChat.tsx`：本地状态 messages（user/assistant 内容、notes 工具/handoff 状态、streaming）、approvals（pending/submitting/approved/rejected/error）、sessionId、input、error、abortRef；发送时追加 user + assistant 占位，`onToken` 追加文本（打字机），`onTool`/`onHandoff`/`onAgent` 追加小字状态，`onApprovalRequired` 追加审批卡片，`onApprovalResolved` 更新卡片；点击批准/拒绝调 `decideSupervisorApproval` 并更新状态；停止调用 `abortRef.abort()`；新会话清空状态和 sessionId；卸载 abort；Tailwind 样式与现有工作台一致（无新依赖）。
   - `web/src/App.tsx` 右侧栏顶部挂载 `<SupervisorChat />`；`web/vite.config.ts` 增加 `/api/agents` → `http://localhost:3100` 代理（保留现有路径）。
5. **认证/安全**：`AGENTS_HTTP_TOKEN` 配置时所有 `/api/agents/*` 除 health 外要求 Bearer；用 sha256 摘要 + timingSafeEqual（遍历不提前返回）比较，错误不回显 token；默认绑定 `127.0.0.1`；SSE/错误不输出 key、堆栈、完整 tool output；`maxTurns`/body 限制/审批超时；客户端断开取消等待。
6. **测试**
   - `agents/test/http-sse.test.ts`（node:test + ScriptedModel/fake API，临时端口 0）：构造 runtime（mcpServer:null、enableTracing:false 或临时 trace）、fake fetch；`createSupervisorHttpServer` 监听随机端口；fetch 读取 SSE 解析辅助函数；测试 token/done（ScriptedModel modelResponse 自动流式产生 output_text_delta）、session 多轮历史与不同 session 隔离、同 session 并发串行、认证 401/health 200/正确 token、非法 JSON/缺 message/非法 session/body 过大、审批 approve 调用 fake API 且 done.approvals approved、reject 不调用 API、未知审批 404、审批超时默认拒绝、guardrail input error 事件且 model.calls=0、客户端断开取消 pending；可用 `agent: runtime.agents.triageDesk` 选项或 scripted handoff 驱动 `start_ticket_run`。
   - `web` 不新增测试运行器；通过 `pnpm --dir web typecheck` / `build` 验证。
7. **真实冒烟**：实现后启动 `pnpm --dir agents serve`（程序加载 `.env`，助手不读取/输出 key），用 Node/curl 观察真实 DeepSeek 的 `token` 增量与 `done`（不强制工具审批）；结束后关闭进程。CI 不运行。

## Risks / Trade-offs

- HTTP SSE 服务是额外本地进程：默认仅 127.0.0.1、可选 Bearer；Web dev 通过 Vite 代理；生产需反代与认证配置，文档说明。
- 内存 session/审批：服务重启丢失；客户端断开取消审批，超时默认拒绝；不会自动批准高风险工具。
- 同 session 并发串行会排队等待；不同 session 并行由 SDK/MCP 客户端处理；涉及真实 LLM 时需注意并发配额（本地演示足够）。
- Node HTTP 手写路由/SSE 需覆盖边界（body 限制、关闭清理、错误映射），测试覆盖；不新增 Express/Hono 依赖。
- Web 不经过 Vite 代理直接访问 3100 时可能遇到跨域（未启用 CORS）；文档要求通过同源/Vite 代理访问。
- SDK `StreamedRunResult` 在客户端断开后若不支持 abort，后台 run 可能继续到完成（已取消审批、停止写入）；后续可给 `runSupervisorTurn` 加 signal 透传。
