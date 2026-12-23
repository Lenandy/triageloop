# api-security Specification

## Purpose

核心 API 的部署安全基线：按认证主体限流、限制 CORS 来源、统一安全响应头，并将关键操作写入不含密钥的审计日志。

## Requirements

### Requirement: 按主体 API 限流

系统 SHALL 对核心业务 API（`/tickets*`、`/approvals*`、`/runs*`、`/auth/me`）实施固定窗口限流：认证启用时按 principal（`tenantId` + `userId` + `role`）计数，本地无认证模式按客户端 IP 计数；窗口与上限由 `TRIAGELOOP_RATE_LIMIT_MAX`（默认 120）与 `TRIAGELOOP_RATE_LIMIT_WINDOW_MS`（默认 60000）配置。超限 MUST 返回 429 与 `Retry-After` 头且不泄露 token；`GET /health` 与 CORS 预检 MUST NOT 计入限流。非法数值配置 MUST 快速失败且不回显敏感值。

#### Scenario: 超限返回 429

- **WHEN** 某 principal 在窗口内超过配置的请求上限继续请求核心 API
- **THEN** 返回 429 与 `Retry-After`，窗口内其他 principal 的请求不受影响，`GET /health` 仍返回 200

#### Scenario: 本地模式与预检不计费

- **WHEN** 认证关闭时本地客户端请求业务 API，或浏览器发送 OPTIONS 预检请求
- **THEN** 本地模式按 IP 限流；OPTIONS 预检不消耗限流额度也不触发认证失败

#### Scenario: 非法限流配置快速失败

- **WHEN** `TRIAGELOOP_RATE_LIMIT_MAX` 或 `TRIAGELOOP_RATE_LIMIT_WINDOW_MS` 为非整数、负数或 0
- **THEN** 启动/创建配置时抛出配置错误，消息包含变量名且不包含 token/密钥

### Requirement: CORS 来源白名单

系统 SHALL 通过 `TRIAGELOOP_CORS_ORIGINS`（逗号分隔的完整 `http(s)` 来源）控制跨域访问，默认允许本地开发来源 `http://localhost:5173` 与 `http://127.0.0.1:5173`；MUST 拒绝 `*` 通配符且 MUST NOT 返回 `Access-Control-Allow-Credentials: true`。白名单来源的预检请求 SHALL 返回 204 并声明允许的方法与请求头（`Authorization`、`X-API-Key`、`Content-Type`）及 `Vary: Origin`；非白名单来源 MUST NOT 获得 `Access-Control-Allow-Origin`。

#### Scenario: 白名单来源预检通过

- **WHEN** 浏览器从白名单 Origin 向 `POST /tickets` 发送带 `Authorization` 的 OPTIONS 预检
- **THEN** 返回 204，响应含该 Origin、允许方法/请求头与 `Vary: Origin`，不公开 401

#### Scenario: 非白名单来源不获得跨域授权

- **WHEN** 请求携带未配置的 Origin 或配置中出现 `*`
- **THEN** 响应不包含 `Access-Control-Allow-Origin`；配置 `*` 时启动/创建配置失败并指出变量名

### Requirement: 统一安全响应头

系统 SHALL 对所有 HTTP 响应（包括 4xx/5xx 错误与 SSE 流）设置安全响应头：`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`、`Permissions-Policy`、`Cross-Origin-Resource-Policy: same-site`，并移除 `X-Powered-By`；响应 MUST NOT 因安全头设置改变正常 JSON/SSE 内容。

#### Scenario: 正常与错误响应均带安全头

- **WHEN** 请求 `GET /health`、受保护的 `GET /tickets`（401）或限流 429
- **THEN** 所有响应均包含上述安全头且不存在 `X-Powered-By`；SSE 响应同样包含安全头

### Requirement: 关键操作审计日志

系统 SHALL 将核心 API 关键操作（工单创建/运行/流式订阅、审批决定、运行恢复、认证失败 401、权限拒绝 403、限流 429）以 JSONL 追加写入 `TRIAGELOOP_AUDIT_LOG_PATH`（默认 `<runtimeDir>/audit/audit.jsonl`）；每条记录 MUST 包含时间戳、动作、方法、路径、状态码、租户/用户/角色（可得时）与耗时毫秒，MUST NOT 包含 Token、`Authorization`/`X-API-Key` 头、请求体或响应体。审计写入失败 MUST NOT 泄露密钥、改变业务响应状态或导致请求崩溃。

#### Scenario: 关键操作写入审计且不泄露 token

- **WHEN** 认证启用时创建工单、决定审批、恢复运行或使用错误 token 访问受保护接口
- **THEN** 审计文件出现对应动作的 JSONL 记录，包含操作者租户/用户/角色与状态码，且全文不包含请求 token 或请求体内容

#### Scenario: 审计写失败不影响响应

- **WHEN** 审计日志路径不可写或写入出错
- **THEN** 业务请求仍按原状态成功或失败返回，不泄露密钥，不因审计异常抛出 500
