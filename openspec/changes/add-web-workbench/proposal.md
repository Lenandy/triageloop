# Proposal: add-web-workbench

## Why

S4/S5 已有完整 REST API、持久化审批与 RunTrace，但用户只能通过 curl/CLI 使用，无法直观看到工单对话、证据引用、审批 Gate 与执行轨迹。S6 增加 NestJS SSE 实时事件流和最小 React 工作台（React + Vite + Tailwind），把已有能力变成可演示、可观察的本地工作台。

## What Changes

- 后端新增进程内 `RunEventBus` 与 `TicketAgent.onTraceEvent` 观察者：每次 Trace 事件落盘后发出通知（不改变 Trace/工具/FSM 语义）。
- 新增 SSE 接口：
  - `GET /tickets/:id/stream`：启动一次运行并流式推送 `run_started`、`trace`、`result`（或 `run_error`），结束后关闭；
  - `GET /runs/:runId/stream`：重放已持久化 Trace 事件，推送 `trace` 后发送 `done` 并关闭；
  - 未知工单/运行在建立流前返回 404；Controller 只做 SSE 转发，不直接依赖 infra。
- 新增前端子项目 `web/`（React + Vite + Tailwind，最小状态，不引入 Redux/Zustand/Router）：工单列表与创建、工单对话/运行、证据引用面板、高风险审批面板（批准/拒绝/原因/修改参数 JSON）、RunTrace 时间线/详情查看；通过 Vite dev proxy 调用现有 REST/SSE。
- 更新 README、新增 ADR 0006 与前后端测试/构建说明；前端由指派的子 agent 使用 `opencode-go/minimax-m4#high` 构建，后端 SSE 与集成由主会话完成。
- 真实浏览器/真实模型冒烟按用户要求最后再做；本轮验证后端 SSE 集成测试与前端 `typecheck`/`build`。

**本 change 不做**：真实 LLM 流式 token、鉴权/多租户、前端路由/重型状态库、复杂设计系统、移动端专门适配、SSE 断线自动重启运行、生产部署/Docker。

## Capabilities

### New Capabilities

- `live-run-streaming`: 通过 SSE 实时推送工单运行 Trace 事件与最终结果，并支持回放已持久化 Trace。
- `web-workbench`: 最小可用的 React 工作台，展示工单、对话、证据引用、审批按钮与 RunTrace。

### Modified Capabilities

（无；现有 REST/CLI/Approval/RunTrace 行为保持兼容，仅增加观察者与 SSE 入口。）

## Impact

- 后端：`contracts` 不新增持久化 schema；`runtime` 新增 `RunEventBus` 与订阅方法；`agent` 增加可选 `onTraceEvent` 回调；`api` 新增 SSE 路由；`app-runtime` 连接 observer 与 bus。
- 前端：新增 `web/`（package.json、Vite/TS/Tailwind 配置、React 源码）；新增依赖仅限 React、React DOM、Vite、@vitejs/plugin-react、Tailwind CSS、@tailwindcss/vite 及对应 TypeScript 类型；不引入重型状态/UI 库。
- 测试：后端 SSE 集成测试（live/replay/404）；前端 TypeScript 类型检查与生产构建。
