# Tasks

## 1. 后端事件观察者与 SSE

- [x] 1.1 `runtime/run-event-bus.ts`（`RunEventBus`/`InMemoryRunEventBus`）；`TicketAgentOptions.onTraceEvent` 在每次事件落盘后通知（异常隔离）；`TicketRuntimeService` 可选 `runEventBus` + `subscribeToTicketEvents`；`app-runtime` 连接 agent observer 与 bus
- [x] 1.2 `TicketsController` 增加 `GET /tickets/:id/stream`（live SSE：run_started/trace/result/run_error，404 前置，断开清理）；`RunsController` 增加 `GET /runs/:runId/stream`（回放 trace+done）；Controller 不 import infra
- [x] 1.3 后端 SSE 集成测试：VPN live 流完整结束、replay 不产生副作用、未知 ticket/run 404、未配置模型时 run_error（或错误流）

## 2. 前端子 agent（minimax-m4#high）

- [x] 2.1 由前端子 agent 在 `web/` 建立 React + Vite + TypeScript + Tailwind 最小项目（仅约定依赖），Vite dev proxy 指向 `http://localhost:3000`
- [x] 2.2 实现工单列表/创建/选择、EventSource 运行流（结束后关闭）、工单详情与对话/时间线
- [x] 2.3 实现证据引用面板、审批面板（批准/拒绝/原因/修改参数 JSON + decide+resume）、RunTrace 查看器（元数据、筛选、事件 payload 展开）
- [x] 2.4 前端 `pnpm --dir web typecheck` 与 `pnpm --dir web build` 通过；`web/.gitignore` 忽略 `node_modules/`、`dist/`

## 3. 主会话复核、文档与验收

- [x] 3.1 主会话审查 `web/` 源码与 API/SSE 契约一致性，修正问题；必要时补后端 SSE/前端边界
- [x] 3.2 写 `docs/adr/0006-sse-web-workbench.md`，更新 README（启动 API + web 两步命令、SSE 契约、功能说明、真实冒烟最后做）
- [x] 3.3 跑全量门禁：server `typecheck`/`lint`/`test`/`validate:data`/`check:boundaries`/`build`/`test:e2e`、web `typecheck`/`build`、`openspec validate add-web-workbench --strict`
- [x] 3.4 OCR delegation 审查并修复问题，追加 S6 报告到 `docs/ocr-review-log.md`、S6 局部模块理解到 `docs/understanding-gates.md`
- [x] 3.5 提交推送并归档 `add-web-workbench`，同步主规格（新增 `live-run-streaming`、`web-workbench`），更新 `HANDOFF.md`；真实模型/浏览器冒烟标记为最后统一执行
