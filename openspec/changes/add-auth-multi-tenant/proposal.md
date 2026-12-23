# Proposal: add-auth-multi-tenant

## Why

当前 REST API 无认证，任何本地/网络客户端都可读写所有工单、审批和运行；数据也只有单一命名空间，无法隔离不同团队/租户。作为内部 IT 服务台加分项，需要在不破坏本地演示/现有测试（默认无认证）的前提下提供可选的 API Token 认证、角色权限和基础多租户隔离。

## What Changes

- 新增 `server/src/auth/`：
  - `createAuthConfig(env)` 读取 `TRIAGELOOP_AUTH_TOKENS`（JSON 数组，每项 `{token, tenantId, userId, role}`），空白/未配置时认证关闭并使用本地默认 principal（`default`/`local`/`admin`）；配置了 token 后启用认证。非法配置抛 `AuthConfigError`（只提变量名/结构，不回显 token）。
  - token 以 SHA-256 摘要 + `timingSafeEqual` 匹配；`AuthPrincipal = { tenantId, userId, role }`，角色 `admin | agent | viewer`。
- 新增 API `AuthGuard` 并与 `TicketsController`、`ApprovalsController`、`RunsController` 集成：
  - 支持 `Authorization: Bearer <token>` 与 `X-API-Key: <token>`；缺失/无效返回 401；`/health` 保持公开；
  - `viewer` 仅允许只读 GET（`GET /tickets/:id/stream` 会启动运行，视为写操作 → 403）；`agent`/`admin` 允许现有全部操作；
  - 认证关闭且无 guard 配置时保持现有测试/本地调用兼容（默认 principal）。
- 新增 `TenantRuntimeRegistry` + `createTenantAwareTicketRuntimeService`：
  - 每个租户拥有独立运行期目录：默认租户使用 base `runtimeDir`；其它租户使用 `<runtimeDir>/tenants/<tenantId>`（JSON 文件或 SQLite DB 均隔离）；首次访问自动用 seed 初始化；
  - Controller 按请求 principal 的 `tenantId` 解析对应 `TicketRuntimeService`（工单/审批/运行/暂停快照/沙箱/SSE 全部租户隔离）；
  - 现有直接注入单个 `TicketRuntimeService` 的测试与 CLI 保持兼容（`resolveTenantRuntime` 无 `forTenant` 时原样返回）。
  - `resetRuntimeData` 同时重置 base 与已有 `tenants/*` 目录（默认保留 runs，`--all` 清空）。
- 新增测试：`auth-config.spec.ts`（配置/匹配/错误不泄露 token/重复 token 拒绝）、`auth-multi-tenant.spec.ts`（401/403、viewer 只读、跨租户隔离、默认无认证兼容、非法 tenantId 拒绝、tenant 自动初始化、reset 覆盖租户）、AppModule 配置测试更新。
- `agents/` REST client 支持可选 `TRIAGELOOP_API_TOKEN`（Bearer），使启用认证后的服务端可被 Supervisor 调用。
- 更新 README（认证配置示例、角色、多租户目录、curl 用法）、ADR 0012、OCR/理解关记录。

**本 change 不做**：OAuth/OIDC/JWT 登录页、用户注册/密码存储、RBAC 细粒度权限管理、租户管理 API、跨租户共享数据、速率限制、MCP 认证（MCP 仍本地 stdio 只读）、Web 工作台登录 UI（可通过代理/注入 header 访问）。
