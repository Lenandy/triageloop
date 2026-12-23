# ADR 0018：API Token 过期/轮换、按主体限流、CORS/安全响应头与关键操作审计

- **状态**：Accepted
- **日期**：2026-12-23
- **关联变更**：`harden-auth-security`

## 背景

`auth-multi-tenant` 与 `auth-ui` 已提供默认关闭的可选静态 API Token（Bearer / X-API-Key）、admin/agent/viewer 角色和目录级租户隔离，但生产化还缺四类基础控制：Token 无过期与轮换手段；核心 API 无限流；没有 CORS 白名单与统一安全响应头；关键操作没有审计记录。下一步 OAuth/OIDC 与租户管理 UI 需要先有可安全部署的 Token 模式基线；按用户约束，本变更不含 OAuth、租户管理 UI、多实例共享存储、Docker，也不改动 agents HTTP 服务与模型路由。

## 决策

1. **Token 过期与平滑轮换（`server/src/auth/auth-config.ts`）**
   - `TRIAGELOOP_AUTH_TOKENS` 条目在 `{token, tenantId, userId, role}` 基础上可选 `expiresAt`（严格 ISO 8601 带时区/`Z` 格式并由 `Date.parse` 校验）；`AuthConfig` 保存毫秒到期时间。
   - `AuthConfig.authenticate(token, nowMs = Date.now())` 只接受未过期条目（`expiresAtMs === undefined || expiresAtMs > nowMs`）；过期、错误与缺失 Token 统一返回 `undefined`，由 `AuthGuard` 返回相同 401，不泄露状态；仍使用 SHA-256 摘要 + `timingSafeEqual`。
   - 同一 principal 可配置多个不同 Token：先加入新 Token、旧 Token 设置临期 `expiresAt`，重启加载配置后重叠期内两枚均有效，到期后旧 Token 自动失效。`AuthConfig` 保持启动时加载，不做热重载/自动签发；重复 Token 仍抛 `AuthConfigError`，非法 `expiresAt` 抛错且消息含变量名、不含 Token 值。未设置 `expiresAt` 永不过期以兼容既有部署。

2. **安全配置（`server/src/security/security-config.ts`）**
   - 新模块 `security`，提供 `SECURITY_CONFIG` 与 `createSecurityConfig(env, { defaultAuditLogPath? })`：
     - `TRIAGELOOP_RATE_LIMIT_MAX`：正整数，默认 120；`TRIAGELOOP_RATE_LIMIT_WINDOW_MS`：整数 ≥ 1000，默认 60000；
     - `TRIAGELOOP_CORS_ORIGINS`：逗号分隔精确 `http(s)` origin，默认 `http://localhost:5173`、`http://127.0.0.1:5173`；拒绝 `*`、路径/通配符，去重；
     - `TRIAGELOOP_AUDIT_LOG_PATH`：留空使用调用方默认路径（AppModule 用 `<runtimeDir>/audit/audit.jsonl`），相对路径 `resolve` 为绝对路径。
   - 非法值抛 `SecurityConfigError`（消息含变量名，不含敏感值）。

3. **按主体固定窗口限流（`server/src/security/rate-limit.guard.ts`）**
   - `RateLimitGuard` 注入可选 `SECURITY_CONFIG`、`AUTH_CONFIG`、`RATE_LIMIT_NOW`（测试时钟）；无 `SECURITY_CONFIG` 时放行，保持直接构造 Controller 的既有测试兼容；AppModule 总是提供。
   - 控制器使用 `@UseGuards(RateLimitGuard, AuthGuard)`（限流先于认证）：从 `req.auth` 或可提取的 Bearer/X-API-Key 经 `AuthConfig.authenticate` 得到 principal 时按 `principal:<tenantId>:<userId>:<role>` 计数；本地无认证、缺失/无效 Token 按 `ip:<req.ip>` 计数（使暴力尝试也受限）；Guard 不修改 `req.auth`，随后 `AuthGuard` 统一处理 401/403 并设置 principal。
   - 内存 Map 固定窗口，计数超过上限时设置 `Retry-After`（秒，至少 1）并抛 429 `Too many requests`；每 256 次请求清理过期桶。`AppController /health` 不挂 Guard；OPTIONS 预检由中间件在 Guard 前 204 结束，不触发认证/限流。单实例内存态，多实例共享不在本次范围。

4. **统一安全响应头、CORS 与审计（`server/src/security/security.middleware.ts` + `audit-log.ts`）**
   - `configureHttpSecurity(app, config, auditLog)` 在 `main.ts` 中 `NestFactory.create` 后、`listen` 前通过 `app.use(...)` 挂载，保证对正常、4xx/5xx、限流与 SSE 响应生效。
   - 每个响应设置 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`、`Permissions-Policy`、`Cross-Origin-Resource-Policy: same-site`，并移除 `X-Powered-By`。
   - CORS 仅对白名单 `Origin` 设置 `Access-Control-Allow-Origin` 与 `Vary: Origin`，不设置 `Access-Control-Allow-Credentials`；白名单 `OPTIONS` 返回 204 + 允许 `GET,POST,OPTIONS` / `Authorization,X-API-Key,Content-Type` / `Max-Age: 600`；非白名单 `OPTIONS` 也返回 204 但不带 ACAO。
   - 审计中间件在响应 `finish` 时记录关键动作：`POST /tickets` → `ticket.create`、`POST /tickets/:id/run` → `ticket.run`、`GET /tickets/:id/stream` → `ticket.stream`、`POST /approvals/:id/decide` → `approval.decide`、`POST /runs/:runId/resume` → `run.resume`；状态码 401/403/429 优先映射为 `auth.failure`/`auth.forbidden`/`rate.limited`。字段：`timestamp`、`action`、`method`、`path`（不含 query）、`statusCode`、`durationMs`，可得时附 `tenantId`/`userId`/`role`；不记录 Token、认证头、请求体、响应体或 query。
   - `AuditLog` 以串行 Promise 队列 `mkdir` 递归 + `appendFile` 写 JSONL，任何序列化/IO 错误被吞掉且不 console 输出，保证审计失败不影响业务响应/不泄露密钥；`flush()` 仅供测试等待队列。
   - `AuthGuard` 在 viewer 角色 403 判断前先设置 `req.auth = principal`，使 403 审计能记录主体，认证/授权语义与错误消息不变。

5. **装配与兼容**
   - `AppModule` 提供 `SECURITY_CONFIG`、`AUDIT_LOG`、`RateLimitGuard`；`main.ts` 调用 `configureHttpSecurity`；`server/src/security/index.ts` 导出模块。无新增第三方依赖，不改 API 响应结构。

## 后果

- 部署可获得 Token 过期/重叠轮换、按主体/IP 限流、CORS 白名单与统一安全响应头，关键操作以不含密钥的 JSONL 审计落盘；默认无认证本地模式、`/health`、既有 Web/Vite 代理与 agents 独立 token 保持兼容。
- 限流与审计为单实例内存/本地文件语义，重启清零、不跨实例共享；审计仅覆盖列出的关键动作（不记录列表读取），路径需运维做日志轮转；Token 仍为静态配置，无自动签发/撤销 API 与 OAuth/OIDC。
- 本地 gitignored `.env.example` 已同步新增 `TRIAGELOOP_CORS_ORIGINS`、`TRIAGELOOP_RATE_LIMIT_MAX`、`TRIAGELOOP_RATE_LIMIT_WINDOW_MS`、`TRIAGELOOP_AUDIT_LOG_PATH` 与 `expiresAt` 说明，用户自行手动填写 `.env`；未读取或提交 `.env`。
