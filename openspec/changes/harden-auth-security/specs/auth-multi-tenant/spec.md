# Spec Delta

## MODIFIED Requirements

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
