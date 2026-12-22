# ticket-runtime-api Specification

## Purpose

提供可复用的工单运行时应用服务、REST API 与 CLI，让内部 IT 服务台三类工单可以通过统一入口完成收单、运行、审批决定与恢复验证，并保持 Controller 只做校验与转发。

## Requirements

### Requirement: 工单运行时服务与 API

系统 SHALL 提供 `TicketRuntimeService` 与 NestJS REST 接口：`POST /tickets`、`GET /tickets`、`GET /tickets/:id`、`POST /tickets/:id/run`、`GET /runs/:runId`、`POST /approvals/:id/decide`、`POST /runs/:runId/resume`。Controller MUST 只做 DTO 校验、HTTP 错误映射与转发，不直接依赖 `infra`；工单创建 MUST 校验必需字段并拒绝重复 ID；错误 MUST 映射为 400/404/409/502/503 且不泄露密钥。

#### Scenario: 三类工单可通过 API 运行

- **WHEN** 通过 API 创建或使用预置的账号锁定、VPN、软件安装/权限三类工单并调用运行接口
- **THEN** VPN 无写动作场景可直接 `Closed`；账号锁定与软件安装场景在 `AwaitApproval` 返回 `pendingApprovalId`，调用审批决定后再调用恢复接口可完成 `Closed` 或 `Escalated`，且 `GET /runs/:runId` 返回完整 RunTrace

#### Scenario: 拒绝审批后无副作用

- **WHEN** 通过 API 对高风险动作提交 `rejected` 决定并恢复运行
- **THEN** 运行返回 `outcome=escalate`、`state=Escalated`，沙箱不发生变化，工单状态为 `escalated`

#### Scenario: 错误输入与未知资源映射

- **WHEN** 提交非法创建工单 DTO、查询不存在的工单/运行/审批、重复作审批决定或对未暂停的 run 调用恢复
- **THEN** API 分别返回 400、404、409 等明确状态码，不返回 500 堆栈或内部密钥信息

### Requirement: 工单 CLI 与默认组合根

系统 SHALL 提供 CLI `run-ticket`，支持 `--ticket <id>` 或 `--message <text>`（可配 `--user`、`--device`）、`--decision approve|reject`（默认 `reject`）、`--decided-by`、`--reason`、`--json`；运行中遇到 `AwaitApproval` 时 MUST 在同一进程内按 CLI 决定完成审批并恢复。组合根 MUST 支持注入 `LlmClient`/`Retriever` 以便测试，并在未配置 `EMBEDDING_MODEL_PATH` 时使用 `Bm25Retriever`、配置后使用 `HybridRetriever`。

#### Scenario: CLI 跑通三类工单

- **WHEN** 使用 CLI 分别运行账号锁定（`--decision approve`）、VPN、软件安装（`--decision approve`）工单
- **THEN** CLI 退出码为 0，输出最终状态与结果；批准路径完成动作与验证，VPN 无写路径不进入审批，拒绝路径无副作用并升级

#### Scenario: CLI 决定默认拒绝

- **WHEN** 高风险工单触发审批但未传 `--decision approve`
- **THEN** CLI 默认使用 `reject` 决定并恢复为 `Escalated`，不会自动批准写操作

### Requirement: RunTrace 记录每次模型调用

系统 SHALL 在每次成功的结构化模型调用后记录 `llm_call` RunTrace 事件，包含 `task`、实际 `model`、`promptVersion`、`schemaVersion`、`attempts`、`repaired`、`usage` 与 `latencyMs`；`TraceEventTypeSchema` MUST 接受 `llm_call`，现有 `schemaVersion=1` 数据保持兼容。

#### Scenario: 每次模型调用可追溯

- **WHEN** 工单运行完成 Triage、Investigate 与 Diagnose 的模型调用
- **THEN** RunTrace 中包含对应的 `llm_call` 事件，顶层 `usage` 为各次调用的累计值，`trace.latencyMs` 非负
