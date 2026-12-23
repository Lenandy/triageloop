# auth-multi-tenant Specification

## Purpose

为 TriageLoop REST API 增加可选的 API Token 认证、角色权限（admin/agent/viewer）与基础多租户隔离：默认本地无认证模式继续可用，配置 token 后业务接口要求认证，并按 tenantId 隔离运行期数据。

## Requirements

### Requirement: API Token 认证配置与验证

系统 SHALL 通过 `TRIAGELOOP_AUTH_TOKENS`（JSON 数组，元素 `{token, tenantId, userId, role}`，可选 `expiresAt` ISO 8601 时间）启用 API Token 认证；未配置或空白时认证关闭并使用默认 principal（`default/local/admin`）。配置后 `/tickets*`、`/approvals*`、`/runs*` MUST 提供 `Authorization: Bearer <token>` 或 `X-API-Key: <token>`，缺失/无效/已过期 MUST 返回 401；`GET /health` MUST 公开。同一 principal MAY 配置多个不同 token 以支持重叠轮换；未设置 `expiresAt` 保持永不过期。token MUST 以摘要 + 固定时间比较；错误/日志/配置错误 MUST NOT 回显 token。非法配置（含非法 `expiresAt`、重复 token）MUST 抛 `AuthConfigError` 且消息含变量名。

#### Scenario: 未认证或无效 token 返回 401

- **WHEN** 认证启用时请求 `GET /tickets` 不带 token 或带错误 token
- **THEN** 返回 401；带有效 token 返回 200 与对应租户数据

#### Scenario: 过期 token 被拒绝且可轮换

- **WHEN** token 条目的 `expiresAt` 已过当前时间，或同一 principal 同时配置新旧两个未过期 token
- **THEN** 过期 token 返回 401；新旧未过期 token 均可认证，旧 token 到期后仅新 token 可用

#### Scenario: 配置错误不泄露 token

- **WHEN** `TRIAGELOOP_AUTH_TOKENS` 为非法 JSON、缺字段、非法 role/tenantId、非法 expiresAt 或重复 token
- **THEN** 抛出 `AuthConfigError`，消息包含变量名但不包含任何 token 值

#### Scenario: 默认本地模式兼容且 health 公开

- **WHEN** 未配置 `TRIAGELOOP_AUTH_TOKENS` 或 guard 无注入配置
- **THEN** 现有 API 调用无需 token，按默认租户/本地 admin 运行；启用认证时 `GET /health` 仍为 200

### Requirement: API 角色权限

认证启用时 `viewer` MUST 仅允许只读 GET/HEAD，且 `GET /tickets/:id/stream` 因会启动运行 MUST 视为写操作返回 403；`agent` 与 `admin` SHALL 允许现有全部业务操作（创建/运行/审批/恢复/流式/只读）。

#### Scenario: viewer 只读

- **WHEN** `viewer` 请求 `POST /tickets`、`POST /tickets/:id/run` 或 `GET /tickets/T-2001/stream`
- **THEN** 返回 403；请求 `GET /tickets` 与 `GET /runs/:runId` 正常返回

### Requirement: 基础多租户运行期隔离

系统 SHALL 提供 `TenantRuntimeRegistry` 与 `createTenantAwareTicketRuntimeService`，按 tenantId 解析/懒加载隔离的运行时：默认租户用 base `runtimeDir`，其他合法 tenantId（`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`）用 `<runtimeDir>/tenants/<tenantId>`。非法 tenantId MUST 被拒绝且不得访问文件系统。非默认租户首次访问 SHALL 自动用 seed 初始化；JSON 与 SQLite 模式均隔离工单/审批/运行/暂停快照/沙箱。

#### Scenario: 跨租户隔离

- **WHEN** acme 租户 token 创建工单后，beta 租户 token 访问同一工单 ID
- **THEN** acme 列表可见该工单；beta 列表不可见且 `GET /tickets/:id` 返回 404；beta 拥有自己的 seed 工单

#### Scenario: 新租户自动初始化

- **WHEN** 首次使用某合法 tenantId 访问业务接口
- **THEN** 系统在 `<runtimeDir>/tenants/<tenantId>` 初始化 JSON 或 SQLite seed 数据并返回 6 条种子工单

#### Scenario: 非法 tenantId 被拒绝

- **WHEN** 调用 `forTenant('../escape')`、`forTenant('')` 或 `forTenant('a/b')`
- **THEN** 抛出 `InvalidTenantIdError` 且不创建/读取任何目录

### Requirement: 租户请求路由与重置覆盖

Controller MUST 按请求 principal 的 tenantId 解析运行时（含 SSE/审批/恢复）；直接注入单个 `TicketRuntimeService`（无 `forTenant`）的用法 MUST 保持兼容。`resetRuntimeData` MUST 同时重置 base 与已有 `tenants/*` 目录：默认保留 runs，`all: true` 清空 runs。

#### Scenario: 重置覆盖租户

- **WHEN** 调用 `resetRuntimeData`（默认或 `all: true`）
- **THEN** base 与已有租户目录的 sandbox/tickets 恢复 seed、approvals/paused 清空；默认保留 runs，`all: true` 清空 runs

#### Scenario: 单服务兼容

- **WHEN** Controller 注入的是普通 `TicketRuntimeService` 且无 `forTenant`
- **THEN** 解析返回原服务，现有 API/测试行为不变
