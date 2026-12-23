# Design

## Context

核心 API 已有可选静态 Bearer/X-API-Key Token（`server/src/auth/auth-config.ts`）、`AuthGuard` 角色校验与目录级多租户隔离（`server/src/runtime/tenant-runtime-registry.ts`）。当前缺口：Token 不会过期且只能整组替换；没有请求限流、CORS 白名单、统一安全响应头；高风险接口没有审计记录。Web 通过 Vite 代理访问核心 API，agents HTTP 服务使用独立入口与 token，本次不改 OAuth/OIDC、租户管理 UI、agents 服务与多实例共享存储。

## Goals / Non-Goals

**Goals:**
- Token 支持可选 `expiresAt` 过期与新旧 Token 重叠轮换，过期返回 401，配置错误不泄露 Token。
- 核心业务 API 按 principal（认证启用）或 IP（本地模式）固定窗口限流，超限 429 + `Retry-After`。
- CORS 白名单、预检处理与统一安全响应头覆盖正常/错误/SSE 响应。
- 关键操作 JSONL 审计，字段固定且不含 Token/认证头/请求体/响应体，写入失败不影响业务。
- 新增可选环境变量有 fail-fast 校验与合理默认值，保持默认无认证本地模式与既有测试兼容。

**Non-Goals:**
- OAuth/OIDC、自动签发/撤销 Token 管理 API、Token 哈希存储、Web 登录 UI 改造。
- 多实例共享限流/审计存储、Redis、反向代理层部署脚本、Docker。
- agents HTTP 服务、MCP、CLI 的认证/限流改造（沿用既有独立 token 边界）。

## Decisions

1. **Token 过期与轮换（`server/src/auth/auth-config.ts`）**
   - `AuthTokenEntrySchema` 增加可选 `expiresAt: string`，要求可解析为有效日期时间（ISO 8601）；转换为毫秒时间戳存入 `StoredAuthTokenEntry.expiresAtMs`。
   - `AuthConfig.authenticate(token, nowMs = Date.now())` 在所有摘要匹配的条目中只接受未过期条目；过期与无效/缺失统一返回 `undefined`（Guard 统一 401，避免泄露 token 状态）；仍使用 SHA-256 摘要 + `timingSafeEqual`。
   - 轮换：同一 principal 允许配置多个不同 token（现有重复 token 检查只拒绝完全相同的 token 字符串）；运维先加入新 token、旧 token 设 `expiresAt` 临期，重启加载新配置后重叠期两枚均可用，到期后旧 token 自动失效。`AuthConfig` 仍为启动时加载，不引入热重载/额外存储。
   - 未设置 `expiresAt` 保持永不过期，兼容现有配置与测试；非法 `expiresAt` 抛 `AuthConfigError`（消息含 `TRIAGELOOP_AUTH_TOKENS`，不含 token 值）。

2. **安全配置模块（`server/src/security/security-config.ts`）**
   - 新模块 `security`（不纳入核心模块约束，只依赖 Node/Express 类型与 Zod），提供 `SECURITY_CONFIG` 注入 token 与 `createSecurityConfig(env, options?)`：
     - `rateLimitMax`：`TRIAGELOOP_RATE_LIMIT_MAX`，正整数，默认 120；`rateLimitWindowMs`：`TRIAGELOOP_RATE_LIMIT_WINDOW_MS`，正整数 ≥ 1000，默认 60000；
     - `corsOrigins`：`TRIAGELOOP_CORS_ORIGINS` 逗号分隔（空项忽略），默认 `['http://localhost:5173', 'http://127.0.0.1:5173']`；每项必须是完整 `http(s)` origin（`new URL(origin).origin === origin`），拒绝 `*`、路径/通配符；
     - `auditLogPath`：`TRIAGELOOP_AUDIT_LOG_PATH` 或调用方传入默认路径（AppModule 用 `join(getDefaultRuntimeDir(), 'audit', 'audit.jsonl')`）。
   - 配置非法抛 `SecurityConfigError`（消息含变量名、不含敏感值）；默认值保证本地开发不受影响。

3. **限流 Guard（`server/src/security/rate-limit.guard.ts`）**
   - `RateLimitGuard` 注入可选 `SECURITY_CONFIG` 与可选 `AUTH_CONFIG`；无配置时放行（保持直接构造 Controller 的既有单测兼容；AppModule 总是提供）。
   - Controller 使用 `@UseGuards(RateLimitGuard, AuthGuard)`，限流先于认证执行：若请求已有 `req.auth` 或可提取的 Bearer/X-API-Key 通过 `AuthConfig.authenticate`，key 为 `principal:<tenantId>:<userId>:<role>`；否则 key 为 `ip:<ip>`（本地模式、无效/缺失 token 均按 IP 限流，防止暴力尝试）。Guard 不修改 `req.auth`，随后 `AuthGuard` 统一处理 401/403 并设置 principal。
   - 固定窗口内存 Map（`key -> { count, resetAt }`）；首次/窗口过期重置计数；超过上限设置 `Retry-After`（秒，至少 1）并抛 429（Nest `HttpException('Too many requests', 429)`），其他主体/窗口不影响；定期清理过期条目避免 Map 无限增长。仅单实例内存态（非目标多实例共享）。
   - 仅挂在 `TicketsController`、`ApprovalsController`、`RunsController`、`AuthController`；`AppController /health` 不挂 Guard。CORS 预检由中间件在 Guard 前以 204 结束，不进入限流/认证。

4. **安全响应头、CORS 与审计中间件（`server/src/security/security.middleware.ts` + `audit-log.ts`）**
   - 提供 `configureHttpSecurity(app, config, auditLog)`：通过 `app.use(expressMiddleware)` 在路由/Guard 之前挂载（`main.ts` 在 `NestFactory.create` 后、`listen` 前调用），保证包括 401/403/429/404/500 与 SSE 的所有响应都经过处理。
   - 每个响应立即设置：`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`、`Permissions-Policy: accelerometer=(), camera=(), geolocation=(), microphone=(), payment=(), usb=()`、`Cross-Origin-Resource-Policy: same-site`，并 `res.removeHeader('X-Powered-By')`；不覆盖 `Content-Type`/SSE 头。
   - CORS：仅当 `Origin` 在白名单时设置 `Access-Control-Allow-Origin: <origin>`、`Vary: Origin`；`OPTIONS` 且 Origin 在白名单时返回 204 + `Access-Control-Allow-Methods: GET,POST,OPTIONS` + `Access-Control-Allow-Headers: Authorization,X-API-Key,Content-Type` + `Access-Control-Max-Age: 600`，不设置 `Access-Control-Allow-Credentials`；非白名单不返回 ACAO。非 OPTIONS 请求设置 `Vary: Origin`（若带 Origin）。
   - 审计：中间件在 `res.on('finish')` 构造记录，由 `AuditLog` 串行 appendFile（`mkdir` 递归）写入 JSONL。动作映射：`POST /tickets` → `ticket.create`；`POST /tickets/:id/run` → `ticket.run`；`GET /tickets/:id/stream` → `ticket.stream`；`POST /approvals/:id/decide` → `approval.decide`；`POST /runs/:runId/resume` → `run.resume`；状态码 401 → `auth.failure`、403 → `auth.forbidden`、429 → `rate.limited`（优先于路由动作）；其他请求不记录。字段：`timestamp`、`action`、`method`、`path`（`req.path` 不含 query）、`statusCode`、`durationMs`，认证可得时加 `tenantId`/`userId`/`role`。不记录 headers/body/query/token。`AuditLog.record` 捕获所有 I/O 错误不抛出、不 console 输出；提供 `flush()` 仅测试等待队列。
   - `AuthGuard` 调整：在 viewer 角色 403 判断前先设置 `req.auth = principal`，使审计能记录 403 的主体；行为与错误消息不变。

5. **模块装配与兼容**
   - `AppModule` 提供 `SECURITY_CONFIG`（`createSecurityConfig(process.env, { defaultAuditLogPath: join(getDefaultRuntimeDir(), 'audit', 'audit.jsonl') })`）、`AUDIT_LOG`（`new AuditLog(path)`）、`RateLimitGuard`（可选注入 token 以兼容现有自定义 TestingModule）。
   - `main.ts` 调用 `configureHttpSecurity(app, app.get(SECURITY_CONFIG), app.get(AUDIT_LOG))`。
   - `server/src/auth/index.ts`、`server/src/security/index.ts`、`server/src/api/index.ts` 按既有导出风格导出；不改 API 响应结构，不新增依赖。

## Risks / Trade-offs

- [限流内存态在重启后清零且不跨实例共享] → 明确为单实例产品化基线；多实例共享留待后续独立变更。
- [AuthGuard 与 RateLimitGuard 各解析一次 token] → 可接受的小成本，换取限流先于认证、未认证暴力尝试也受限且不改变 req.auth；`authenticate` 只做摘要比较。
- [审计文件增长/写失败] → 仅记录关键动作（不含读列表），异步串行 append 容错；路径由运维配置并可放日志轮转。
- [CORS 默认仅本地开发来源] → 生产部署需显式设置 `TRIAGELOOP_CORS_ORIGINS`；拒绝 `*` 避免 Token API 被任意站点跨域调用。
- [既有自定义 TestingModule 未提供 SECURITY_CONFIG] → RateLimitGuard `@Optional()` 回退放行、安全中间件仅在 `main.ts`/集成测试中显式挂载，确保既有测试不变；新增安全测试通过 provider/helper 覆盖真实行为。

## Migration Plan

无数据迁移。已有部署无需修改即可继续（`expiresAt` 可选、新增环境变量均有默认值）；启用认证后可按需为 Token 加 `expiresAt`、配置 CORS 来源与审计路径，重启生效。回滚可移除新增 Guard/中间件并恢复 `auth-config.ts`（无持久化结构变更）。

## Open Questions

无。
