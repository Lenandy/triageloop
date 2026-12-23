# Proposal

## Why

当前 `auth-multi-tenant` 已支持可选静态 API Token、角色权限与目录级租户隔离，但 Token 无过期/轮换约束，API 无限流、CORS 白名单、安全响应头，也缺少关键操作审计；在进入 OAuth/OIDC 与租户管理 UI 之前，需要先把现有 Token 模式产品化为可安全部署的基线。

## What Changes

- **Token 过期与轮换（`auth-multi-tenant`）**：`TRIAGELOOP_AUTH_TOKENS` 条目可选 `expiresAt`（ISO 8601 时间）；过期 Token MUST 返回 401。允许同一 principal 配置多个不同 Token 以支持灰度轮换（新 Token 生效、旧 Token 设置临期 `expiresAt` 后自然过期）；重复 Token、非法 `expiresAt` 等配置错误仍抛出 `AuthConfigError` 且不泄露 Token 值。未设置 `expiresAt` 的条目保持永不过期，兼容现有配置与默认关闭模式。
- **按主体限流**：核心 API（`/tickets*`、`/approvals*`、`/runs*`、`/auth/me`）按认证 principal（`tenantId + userId + role`）限流；本地无认证模式按客户端 IP 限流；固定窗口，超限返回 429 + `Retry-After`，不泄露 Token；`/health` 与 CORS 预检不计入。
- **CORS 白名单与安全响应头**：新增 `TRIAGELOOP_CORS_ORIGINS` 逗号分隔来源白名单（默认本地开发来源 `http://localhost:5173`、`http://127.0.0.1:5173`；拒绝 `*` 通配符，不启用 `Access-Control-Allow-Credentials`）；处理预检请求并设置 `Vary: Origin`。所有响应（含错误与 SSE）统一设置 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`、`Permissions-Policy`、`Cross-Origin-Resource-Policy: same-site`，并移除 `X-Powered-By`。
- **关键操作审计**：以 JSONL append-only 方式写入审计日志（`TRIAGELOOP_AUDIT_LOG_PATH`，默认 `<runtimeDir>/audit/audit.jsonl`），记录关键操作（工单创建/运行/流式订阅、审批决定、运行恢复、认证失败/403/限流 429）的时间、动作、方法、路径、状态码、租户/用户/角色、耗时；MUST NOT 记录 Token、Authorization/X-API-Key、请求体或响应体。审计写入失败不得破坏业务响应或泄露密钥。
- **配置与兼容性**：新增配置集中在安全配置模块并 fail-fast 校验（非法数值/来源不泄露敏感值）；`TRIAGELOOP_AUTH_TOKENS` 为空时保持默认无认证本地模式和 `/health` 可用；不新增第三方依赖。

**非目标**：OAuth/OIDC、租户管理 UI、多实例共享限流/审计存储、Token 加密存储/自动签发、Web UI 改造、agents HTTP 服务改造、Docker。

## Capabilities

### New Capabilities

- `api-security`：核心 API 的按主体限流、CORS 白名单、统一安全响应头与关键操作审计日志。

### Modified Capabilities

- `auth-multi-tenant`：在可选静态 API Token 认证之上增加 Token 过期校验、平滑轮换配置与既有兼容语义。

## Impact

- 代码：`server/src/auth/auth-config.ts`、`server/src/api/auth.guard.ts`、各 API Controller 的 Guard、新增 `server/src/security/**`（配置、限流 Guard、安全中间件/审计日志）、`server/src/app.module.ts`。
- 配置：新增可选环境变量 `TRIAGELOOP_CORS_ORIGINS`、`TRIAGELOOP_RATE_LIMIT_MAX`、`TRIAGELOOP_RATE_LIMIT_WINDOW_MS`、`TRIAGELOOP_AUDIT_LOG_PATH`，`TRIAGELOOP_AUTH_TOKENS` 条目新增可选 `expiresAt`；本地 gitignored `.env.example` 同步说明，不提交 `.env`。
- 测试/文档：新增 auth 过期/轮换、限流、CORS/安全头、审计、配置校验单测与集成测试；更新 README、ADR、OCR 审查记录、理解关与 OpenSpec 主规格；无新增依赖、无 API 响应结构破坏。
