# web-workbench Specification

## Purpose

提供一个本地可运行的最小 React 工作台，让用户无需 curl/CLI 就能选择或创建工单、运行并观察流式事件、查看证据引用、在审批 Gate 批准/修改/拒绝，并浏览完整 RunTrace。

## Requirements

### Requirement: 工单列表、创建与运行

`web/` SHALL 使用 React + Vite + Tailwind 构建，并通过 Vite dev proxy 调用现有 `/tickets`、`/approvals`、`/runs`、`/health` 接口；用户 MUST 能够查看工单列表、选择工单、创建新工单，并用 EventSource 订阅 `GET /tickets/:id/stream` 运行工单、显示实时状态与最终结果；收到 `result` 或 `run_error` 后 MUST 关闭 EventSource，避免自动重连再次触发运行。不得引入 Redux/Zustand 等重型状态库。

#### Scenario: 选择 VPN 工单运行并观察完成

- **WHEN** 用户选择预置 VPN 工单并点击运行
- **THEN** 页面显示实时 Trace 状态/事件推送，最终显示 `Closed / resolved` 与更新后的工单状态

#### Scenario: 创建新工单

- **WHEN** 用户填写消息、可选工号/设备并提交创建表单
- **THEN** 前端调用 `POST /tickets`，列表刷新并自动选中新工单；空消息不提交并提示错误

### Requirement: 证据引用与审批操作

工作台 SHALL 从 RunTrace 的检索/诊断事件展示证据引用面板，至少显示被引用的 `docId#chunkId`、标题、片段与检索分数；高风险工单暂停在 `awaiting_approval` 时 MUST 显示审批面板，加载 `GET /approvals/:id` 的待审批工具/参数/摘要，支持批准、拒绝、填写原因以及编辑参数 JSON 后批准；操作 MUST 调用 `POST /approvals/:id/decide` 与 `POST /runs/:runId/resume` 并更新最终结果；拒绝为默认安全选项，JSON 非法时 MUST 阻止提交并提示。

#### Scenario: 审批批准解锁工单

- **WHEN** 账号锁定工单运行到 `AwaitApproval`
- **THEN** 页面显示审批面板；审批人点击批准后调用 decide 与 resume，页面更新为 `Closed / resolved` 并展示解锁后的 RunTrace

#### Scenario: 修改参数后批准

- **WHEN** 审批人在参数 JSON 中修改 `softwareId` 后点击批准
- **THEN** 前端发送 `modifiedArgs`，审批记录与最终结果反映修改后的动作，JSON 非法时不发送请求并显示校验错误

#### Scenario: 拒绝审批

- **WHEN** 审批人点击拒绝并提交原因
- **THEN** 前端发送 `decision=rejected` 并恢复运行，页面显示 `Escalated`，不显示为已解决

### Requirement: RunTrace 查看与最小对话视图

工作台 SHALL 展示当前运行的工单消息与运行过程摘要（对话/时间线形式），并提供 RunTrace 查看器：顶部元数据（runId、ticketId、state、outcome、model、promptVersion、schemaVersion、usage、latencyMs）与事件列表/详情（seq、type、state、at、payload JSON），支持按事件类型筛选或折叠详情；对暂停/恢复后的最终 Trace MUST 用最新结果刷新。

#### Scenario: 查看完整 RunTrace

- **WHEN** 一次运行结束或审批恢复结束
- **THEN** 页面展示最终 Trace 的事件数量、状态迁移、工具调用、审批事件与结构化 payload，用户可展开查看详情

#### Scenario: 刷新恢复前状态

- **WHEN** 页面刷新后重新选择工单
- **THEN** 页面通过 REST 重新加载工单列表与选中工单详情；若本地仍有 runId 可重新拉取 RunTrace 展示，不要求后端保存 UI 本地状态
