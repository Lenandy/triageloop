# ADR 0006：SSE 实时事件流与最小 React 工作台

- **状态**：Accepted
- **日期**：2026-12-22
- **关联变更**：`add-web-workbench`（S6）

## 背景

S4/S5 已提供完整 REST API、持久化审批与 RunTrace，但只能通过 curl/CLI 使用。S6 需要一个可在本地演示的最小工作台：选择/创建工单、实时观察运行、查看证据引用、在高风险审批 Gate 批准/修改参数/拒绝，并浏览完整 RunTrace。约束是：核心 Agent 不能依赖 NestJS/HTTP；不破坏已有 REST/FSM/工具/审批契约；前端保持最小依赖（不引入 Router/Redux/Zustand/UI 库）。

## 决策

1. **观察者 + 进程内事件总线，核心保持纯净**
   - `runtime/run-event-bus.ts` 新增 `RunEventBus` / `InMemoryRunEventBus`（core，不依赖 Nest）：按 `ticketId` 订阅 `RunTraceNotification { runId, ticketId, trace, event }`；发布时监听器异常被隔离。
   - `TicketAgentOptions` 增加可选 `onTraceEvent`：`recordEvent` 在 Trace 保存到 `RunStore` 之后调用；回调异常被吞掉，不影响运行/落盘。Trace 持久化语义、FSM、工具调用完全不变。
   - `TicketRuntimeService` 接受可选 `runEventBus` 并暴露 `subscribeToTicketEvents(ticketId, listener): () => void`（未注入时返回 noop，现有构造/测试保持兼容）。
   - `app-runtime.ts` 创建 `InMemoryRunEventBus`，同时注入 Agent 观察者与 runtime，作为组合根连接两者。

2. **SSE 路由（Controller 只做转发）**
   - `GET /tickets/:id/stream`：
     1. 先 `runtime.getTicket(id)` 校验存在，未知工单在 SSE headers 之前返回 404；
     2. 写 `text/event-stream` headers（`no-cache, no-transform`、`X-Accel-Buffering: no`）并 `flushHeaders()`；
     3. 先订阅，再 `await runtime.runTicket(id)`；收到首个 trace 通知时发 `run_started {runId,ticketId}`，每条通知发 `trace {runId,ticketId,event}`；
     4. 成功发 `result`（完整 `AgentRunResult`）并 `res.end()`；异常经 `toHttpException` 映射后发 `run_error {statusCode,message}` 并 `res.end()`；
     5. 客户端断开（`req.on('close')`）取消订阅并阻止后续写入；`finally` 中清理监听；单进程内同一工单可多订阅者。
   - `GET /runs/:runId/stream`：先 `runtime.getRun(runId)` 校验（未知 404）；按序重放持久化 Trace 每条为 `trace {runId,ticketId,event}`，最后发 `done {runId,ticketId}`；不重新执行 Agent、不产生副作用。该回放也可作为跨进程/断线后的兜底观察方式。
   - `api/sse.ts` 封装 headers、事件写帧与 `HttpException` 消息提取；Controller 不 import `infra`，边界检查保持 0 环。

3. **前端 `web/` 独立最小项目**
   - React + Vite + TypeScript + Tailwind CSS（`@tailwindcss/vite`），独立 `package.json`/`pnpm-lock.yaml`，Vite dev proxy 将 `/tickets`、`/approvals`、`/runs`、`/health` 代理到 `http://localhost:3000`；前端不跨项目 import 服务端代码，手写对齐 HTTP/SSE 契约的类型。
   - 仅用 React hooks 管理状态；API/SSE 封装在 `src/lib/`，组件在 `src/components/`。
   - 关键交互约定：
     - 运行工单用 `EventSource('/tickets/:id/stream')`；收到 `result` 或 `run_error` 后必须 `close()`，切换工单/卸载也要关闭，避免 EventSource 自动重连再次触发运行；运行中禁用重复点击。
     - 审批面板仅在 `outcome === 'awaiting_approval'` 且有 `pendingApprovalId` 时显示：加载 `GET /approvals/:id`，参数 JSON 文本域可编辑；批准时若 JSON 与原始 `args` 不同则作为 `modifiedArgs` 发送，非法 JSON/非对象阻止提交并显示中文错误；拒绝不发送 `modifiedArgs`。`decide` 成功后调用 `POST /runs/:runId/resume` 并刷新结果/Trace/工单。
     - 证据面板从 Trace 的 `retrieval` 结果与 `diagnosis.evidenceRefs` 关联并高亮；RunTrace 查看器提供元数据、事件列表、类型筛选与 payload 展开；对话/时间线从工单消息与 Trace 事件生成摘要。
   - 依赖白名单：`react`、`react-dom`、`vite`、`@vitejs/plugin-react`、`tailwindcss`、`@tailwindcss/vite`、`typescript`、`@types/react`、`@types/react-dom`；不引入 Router/Redux/Zustand/axios/UI 库。

4. **验证策略**
   - 后端利用 `app-runtime` 可注入 `FakeLlm`/`UnavailableLlmClient`，集成测试覆盖 live SSE（`run_started` → 多条 `trace` → `result` 且 `resolved/Closed`）、replay SSE（trace 与持久化一致 + `done`）、未知 ticket/run 404、未配置模型时 `run_started` + `trace` + `run_error(503)` 且无 `result`。
   - 前端由子 agent（`opencode-go/minimax-m4#high`）实现并执行 `pnpm --dir web typecheck` / `pnpm --dir web build`；主会话复核源码与契约。
   - 真实模型与真实浏览器冒烟按用户要求放在最后统一执行；本轮未读取密钥、未调用真实模型或浏览器。

## 后果

- 工作台可本地两步启动（`pnpm --dir server start` + `pnpm --dir web dev`），复用全部现有 REST/审批/持久化能力，无新增后端持久化 schema 或迁移。
- 进程内事件总线只在单进程有效；跨进程实时观察需轮询或 `/runs/:runId/stream` 回放。SSE 以 GET 触发运行是本地 MVP 的简化，前端通过终态关闭规避 EventSource 自动重连；后续可改为 `fetch` POST 流或提交 run 后再订阅。
- 前端新增 React/Vite/Tailwind 依赖与独立 lockfile，不进入 server 依赖树；无前端测试框架，质量由 `tsc --noEmit`、Vite 生产构建、主会话代码审查与最终浏览器冒烟保障。
- SSE 帧仅承载 Trace 事件与最终结果，不推送真实 LLM token；如需 token 流可在后续把模型流事件接入同一总线。
