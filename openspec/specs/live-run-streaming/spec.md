# live-run-streaming Specification

## Purpose

通过 NestJS SSE 将工单运行的 Trace 事件与最终结果实时推送给客户端，并支持回放已持久化的 Trace；保持 Controller 只做流式转发，核心 Agent 通过观察者端口发布事件而不依赖 HTTP/NestJS。

## Requirements

### Requirement: 工单运行 SSE 流

系统 SHALL 提供 `GET /tickets/:id/stream`（`text/event-stream`）：在订阅事件后启动该工单运行，按事件顺序推送 `run_started`（`{runId,ticketId}`）、若干 `trace`（`{runId,ticketId,event}`）以及最终 `result`（完整 `AgentRunResult`）；运行出错时推送 `run_error`（`{statusCode,message}`）。响应 MUST 在 `result` 或 `run_error` 后关闭；未知工单 MUST 在建立 SSE 前返回 404；客户端断开 MUST 取消订阅。Controller MUST NOT 直接依赖 `infra`。

#### Scenario: 运行 VPN 工单并实时收到事件与结果

- **WHEN** 客户端请求 `GET /tickets/T-2002/stream`
- **THEN** 响应为 `text/event-stream`，依次包含 `run_started`、多条 `trace` 和 `result`，`result.outcome=resolved`、`state=Closed`，随后连接关闭

#### Scenario: 未知工单返回 404

- **WHEN** 客户端请求 `GET /tickets/T-NOPE/stream`
- **THEN** 在建立事件流前返回 404

#### Scenario: 运行失败以 run_error 结束

- **WHEN** 运行中模型配置缺失等错误导致 Agent 抛出错误
- **THEN** SSE 推送 `run_error`（含状态码与错误消息）并关闭连接，不保持悬挂

### Requirement: Trace 回放 SSE

系统 SHALL 提供 `GET /runs/:runId/stream`，按 `seq` 顺序重放持久化 RunTrace 中每个事件为 `trace` 事件，最后发送 `done` 并关闭；未知 `runId` MUST 返回 404。回放 MUST NOT 重新执行 Agent 或产生副作用。

#### Scenario: 重放已持久化 Trace

- **WHEN** 对已完成运行请求 `GET /runs/:runId/stream`
- **THEN** 依次收到与持久化 Trace 一致的 `trace` 事件，最后收到 `done`，工单/沙箱状态不变

#### Scenario: 未知 runId 返回 404

- **WHEN** 请求 `GET /runs/run-nope/stream`
- **THEN** 返回 404
