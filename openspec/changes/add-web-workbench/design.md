# Design: add-web-workbench

## Context

S4/S5 提供了 REST API、审批修改参数、持久化快照与 RunTrace；前端是从零新增的本地最小工作台。S6 需要在不改现有 REST/FSM/工具/审批契约的前提下，增加实时 SSE 流与 React 页面。真实模型/浏览器最终冒烟按用户要求最后做；本轮验证后端 SSE 集成测试与前端 typecheck/build。

## Goals / Non-Goals

**Goals**：NestJS SSE 实时推送运行事件并支持 Trace 回放；React + Vite + Tailwind 最小工作台覆盖工单列表/创建、运行对话、证据引用、审批（批准/拒绝/修改参数）、RunTrace 查看；核心不依赖 Nest/HTTP。

**Non-Goals**：真实 LLM token 流式、鉴权、前端路由/重型状态、Docker/部署、SSE 自动重启运行、移动端专门设计、真实模型/浏览器冒烟（后续）。

## Decisions

### 1. 模块、端口与依赖方向（写码前必答）

- **后端模块**：
  - `runtime/run-event-bus.ts`（core）：`RunEventBus`/`InMemoryRunEventBus`，按 `ticketId` 订阅 `{runId,ticketId,trace,event}` 通知；不依赖 Nest。
  - `agent/ticket-agent.ts`（core）：`TicketAgentOptions` 增加可选 `onTraceEvent?: (notification) => void`；`recordEvent` 保存 Trace 后触发（观察者异常被吞掉，不影响核心运行/落盘）。
  - `runtime/ticket-runtime-service.ts`：构造依赖可选 `runEventBus`；暴露 `subscribeToTicketEvents(ticketId, listener): () => void`（无 bus 时返回 noop，保持现有测试/构造兼容）。
  - `app-runtime.ts`：创建 `InMemoryRunEventBus`，同时注入 `TicketRuntimeService` 与 `TicketAgent.onTraceEvent` 发布通知。
  - `api/`：`TicketsController` 增加 SSE 路由（使用 Express `Response` 写 `text/event-stream`）；`RunsController` 增加 Trace 回放 SSE；Controller 只做校验/流式转发/错误映射，不 import infra。
  - 无持久化 schema 变化；`RunTrace`/`AgentRunResult` 不变；无迁移。
- **前端模块**：`web/` 独立 Vite 项目（独立 package.json/lock），React 19 + TypeScript + Vite + Tailwind CSS；无 Router/Redux/Zustand；按 `src/components/*` 与 `src/lib/*` 简单拆分；API/SSE 封装在 `lib/api.ts`，类型手写与后端返回对齐（不跨项目 import server 代码）。
- **依赖方向**：`runtime` 仍为 core；Bus 不 import Nest；`api` SSE 只依赖 runtime/contracts；前端只通过 HTTP/SSE 通信。`check:boundaries` 保持 0 环。
- **测试/评测**：后端新增 Nest 测试模块 + JSON/FakeLlm SSE 集成测试（live/replay/404/run_error）；前端 `pnpm --dir web typecheck` 与 `pnpm --dir web build` 通过；不引入前端测试框架（最小化），真实浏览器冒烟后续做。

### 2. SSE 契约

- `GET /tickets/:id/stream`（`TicketsController`）：
  1. 先调用 `runtime.getTicket(id)` 校验工单存在；未知返回 404（建立 SSE 之前）。
  2. 设置 headers：`Content-Type: text/event-stream; charset=utf-8`、`Cache-Control: no-cache, no-transform`、`Connection: keep-alive`、`X-Accel-Buffering: no`；`res.flushHeaders?.()`。
  3. 先订阅 `runtime.subscribeToTicketEvents(id, listener)`；listener 收到 trace 通知时：首次收到某 runId 时写 `event: run_started\ndata: {"runId","ticketId"}\n\n`，随后对每条通知写 `event: trace\ndata: {"runId","ticketId","event"}\n\n`。
  4. 调用 `runtime.runTicket(id)`（等待完成）；成功后写 `event: result\ndata: <AgentRunResult JSON>\n\n`；若捕获异常用 `toHttpException` 提取 `statusCode/message`，写 `event: run_error\ndata: {"statusCode","message"}\n\n`；最后 `res.end()` 并取消订阅。
  5. 客户端断开（`req.on('close')`）时取消订阅并标记 closed，不再写入；后台运行可继续完成。
- `GET /runs/:runId/stream`（`RunsController`）：先 `runtime.getRun(runId)` 校验（404 在 SSE 前）；设置 SSE headers；按事件顺序写每条 `event: trace\ndata: {"runId","ticketId","event"}\n\n`；最后写 `event: done\ndata: {"runId","ticketId"}\n\n` 并 end；不重新运行 Agent。
- 前端 `EventSource` 注意：SSE 服务端结束后浏览器会自动重连，因此前端在收到 `result`/`run_error`（或主动停止）后必须 `eventSource.close()`。

### 3. 前端工作台设计（由子 agent 实现）

- 技术栈：React + React DOM + Vite + @vitejs/plugin-react + TypeScript + Tailwind CSS（`@tailwindcss/vite` 插件）；依赖仅限这些 + 类型包；不引入 UI 库/状态库/Router。
- Vite dev proxy：`/tickets`、`/approvals`、`/runs`、`/health` → `http://localhost:3000`（不改后端路径）；`pnpm --dir web dev` 默认端口 5173。
- 布局：左侧工单列表 + 新建工单表单；右侧工作区：
  - 顶部工单详情（id/message/status/userId/deviceId/notes）与 Run 按钮（EventSource 订阅 `/tickets/:id/stream`，运行中禁用、显示流式状态；收到 `result` 设置结果与 Trace；`run_error` 显示错误并关闭连接）；
  - 中部标签/分栏：对话/时间线、证据引用、审批面板（仅在 `outcome=awaiting_approval` 或存在 pending approval 时显示）、RunTrace 查看器；
  - 审批面板：加载 `GET /approvals/:pendingApprovalId` 显示 tool/args/summary/risk/status；原因输入；参数 JSON 文本域（默认 JSON.stringify(approval.args, null, 2)）；按钮「批准」「拒绝」；批准时若文本域 JSON 与原始 args 不同则发送 `modifiedArgs`（JSON.parse 失败时阻止并提示）；调用 `POST /approvals/:id/decide`（body `{decision, decidedBy, reason?, modifiedArgs?}`），成功后再调用 `POST /runs/:runId/resume`；更新 result/trace/工单列表与详情；错误显示明确消息；
  - 证据引用：从最新 Trace 的 `retrieval` 事件 `payload.results`（`{docId,chunkId,title,docType,snippet,score}`）与 `diagnosis` 事件 `payload.diagnosis.evidenceRefs`（`docId#chunkId`）关联，高亮被引用项，显示引用标识/标题/片段/分数；无证据时显示空态；
  - 对话/时间线：用户工单消息 + 按 Trace 事件生成的运行摘要（状态迁移、检索数量、工具调用/结果、诊断摘要、审批请求/决定、执行/验证、终态）；
  - RunTrace 查看器：元数据（runId/ticketId/state/outcome/model/promptVersion/schemaVersion/usage/latencyMs/event count）与可展开事件列表（seq/type/state/at/payload JSON），可按事件类型筛选；
  - 基础空态/加载/错误提示、中文 UI、Tailwind 响应式简洁样式。
- 状态管理仅用 React hooks（useState/useEffect/useRef/useMemo）；API 类型/封装放 `src/lib/api.ts`。

### 4. 后端测试与验证

- 后端 SSE 测试（`api/runtime-api.spec.ts` 或新 spec）：用 `createDefaultTicketRuntimeService`（显式 FakeLlm + 临时 runtimeDir + LexicalRetriever）建 app；`GET /tickets/T-2002/stream` 收集响应文本，断言包含 `event: run_started`、多条 `event: trace`、`event: result` 且最终 `resolved/Closed`；`GET /runs/:runId/stream` 断言 `trace` 顺序/`done` 且工单沙箱未变；未知 ticket/run SSE 返回 404；配置缺失时 `run_error`（可选，用 AppModule 503 测试覆盖未知/错误映射；SSE 错误分支可测 `UnavailableLlmClient` runtime）。
- 前端由子 agent（模型 `opencode-go/minimax-m4#high`，已查询模型库参数）在 `web/` 完成并跑 `pnpm --dir web typecheck`、`pnpm --dir web build`；主会话复核源码、集成与 OCR 审查。

## Risks / Trade-offs

- SSE 使用 EventSource GET 触发运行（非 POST）→ 使用简单且支持浏览器 EventSource；前端收到终态即 close，避免自动重连重复运行；本地 MVP 可接受，后续可换 fetch-stream POST。
- 进程内事件总线仅覆盖同一进程；跨进程实时观察需后续轮询/持久化事件流；`/runs/:runId/stream` 回放已持久化 Trace 可兜底。
- 前端依赖较多（React/Vite/Tailwind）但均为标准前端最小栈；独立 `web/` package/lock，不污染 server 依赖。
- 真实模型与浏览器冒烟未在本轮执行（按用户要求最后做），本轮依靠后端 SSE 测试、前端 build 和代码审查保证契约一致；README 提供启动两步命令，最后统一冒烟。

## Migration Plan

无持久化/API 破坏性变更；新增 SSE 路由与可选观察者；前端新目录。README 补充 web 启动/构建命令；真实冒烟最后统一执行。

## Open Questions

无。
