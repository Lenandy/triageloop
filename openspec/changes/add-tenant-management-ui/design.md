# Design

## Context

`auth-multi-tenant` 已有 `TenantRuntimeRegistry`（默认租户 base `runtimeDir`，其他 `<runtimeDir>/tenants/<tenantId>`，静态 Token + OIDC 主体带 tenantId）、角色 admin/agent/viewer、安全限流/审计与 Web Token/OIDC 登录。当前没有租户列表/初始化/重置的管理入口。本变更新增受平台管理员策略保护的租户管理 API 与 Web 面板，不新增依赖、不改现有数据隔离与工单接口。

## Goals / Non-Goals

**Goals:**
- 显式平台管理员配置 `TRIAGELOOP_PLATFORM_ADMINS`（`tenantId:userId` 列表），本地无认证模式默认允许 `default/local/admin`；认证启用时仅列出的 `admin` 可管理。
- 租户列表摘要（不含其他租户工单内容）、幂等创建初始化、按租户重置并刷新运行时缓存、审计租户创建/重置。
- Web 管理员面板：列出/创建/重置租户，错误中文提示，保留现有功能。

**Non-Goals:**
- 跨租户读取工单内容、租户配额/计费、自动 Token 签发/撤销、租户管理审计查询 UI、多实例共享存储。

## Decisions

1. **平台管理员配置（`server/src/tenants/tenant-admin-config.ts`）**
   - `TENANT_ADMIN_CONFIG` 注入 token；`TenantAdminConfigError`。
   - `createTenantAdminConfig(env)` 解析 `TRIAGELOOP_PLATFORM_ADMINS`：逗号分隔，每项严格 `tenantId:userId`（split 仅 1 个 `:`；tenantId 匹配 `TENANT_ID_PATTERN`；userId 非空且不含空白/控制字符）；非法格式抛错（消息含 `TRIAGELOOP_PLATFORM_ADMINS`，不含其他值）；空值得到空集合。
   - `isPlatformAdmin(principal, config, authEnabled)`：必须 `role === 'admin'`；`!authEnabled` 时允许本地默认主体（`tenantId==='default' && userId==='local'`）或也可允许任意本地 admin（本地模式默认 principal 就是 default/local，故只允许 `default/local` 更严格）；`authEnabled` 时要求 `${tenantId}:${userId}` 在集合中。

2. **单租户重置辅助（`server/src/infra/reset-runtime.ts`）**
   - 导出 `resetRuntimeDataOnly(options)`：调用内部 `resetRuntimeDataInternal(options, false)`，不扫描/重置子租户目录；用于指定租户目录（默认租户传 base runtimeDir，其他传 `<base>/tenants/<id>`）。保持 `resetRuntimeData` 既有语义（含 tenants）不变。

3. **运行时缓存重置（`server/src/runtime/tenant-runtime-registry.ts`）**
   - `TenantRuntimeRegistry` 新增 `async resetTenant(tenantId, reset: (normalizedTenantId: string) => Promise<void>): Promise<TicketRuntimeOperations>`：先删除该 tenantId 的缓存 Promise，执行 reset 回调重置文件，再调用 `createRuntime(normalized)` 重建并写入缓存（默认租户同步更新 `defaultRuntime` 引用，改为非 readonly）；失败时清理缓存并抛错。核心 runtime 不依赖 infra，重置文件由调用方回调完成。
   - 保留 `forTenant` 懒加载/失败清理语义；`subscribeToTicketEvents` 默认租户使用更新后的 `defaultRuntime`。

4. **租户管理服务（`server/src/tenants/tenant-management-service.ts`）**
   - `TENANT_MANAGEMENT_SERVICE` 注入 token；接口：
     - `listTenants(principal): Promise<TenantSummary[]>`；
     - `createTenant(tenantId): Promise<TenantSummary>`；
     - `resetTenant(tenantId, includeRuns): Promise<TenantSummary>`；
     - `assertPlatformAdmin(principal, authEnabled): void`（抛 `TenantAdminForbiddenError`，controller 转 403）。
   - 依赖 `runtime`（`TicketRuntimeOperations & { forTenant?; resetTenant? }`）、`runtimeDir`、`seedDir`、`defaultTenantId`、`storageKind`（`resolveRuntimeStoreKind(env)`）、`authConfig`（可选，取配置租户 `tenantIds()`）、`adminConfig`。
   - 已知租户集合：`default` + `runtimeDir/tenants/*` 目录名（`readdir` 容 ENOENT）+ `authConfig.tenantIds()` + 当前 principal.tenantId；去重排序。
   - `initialized`：默认租户检查 `<runtimeDir>/tickets.json` 或 `triageloop.sqlite` 存在；其他检查 `<runtimeDir>/tenants/<id>` 下同逻辑。`ticketCount`：仅 initialized 时通过 `runtime.forTenant(tenantId)` 后 `listTickets().length` 获取（默认租户直接用 runtime）；无 forTenant 或未初始化返回 0。`storageKind` 为 `json`/`sqlite`。
   - `createTenant(tenantId)`：`assertValidTenantId`；调用 `forTenant(tenantId)`（首次自动 seed，已有目录/数据不覆盖，满足幂等）；返回摘要。
   - `resetTenant(tenantId, includeRuns)`：`assertValidTenantId`；计算 tenantDir；若 runtime 有 `resetTenant` 方法则调用并传入 `() => resetRuntimeDataOnly({ runtimeDir: tenantDir, seedDir, all: includeRuns })`；否则直接 reset 文件（测试/无 registry 兼容）并返回摘要；重置后摘要重新读取 ticketCount。非法 tenantId 抛 `InvalidTenantIdError` -> controller 400。

5. **API（`server/src/api/tenants.controller.ts`）**
   - `@Controller('tenants') @UseGuards(RateLimitGuard, AuthGuard)`；构造注入 `TICKET_RUNTIME_SERVICE`（或 `TENANT_MANAGEMENT_SERVICE`）、`TENANT_ADMIN_CONFIG`/`TENANT_MANAGEMENT_SERVICE`、可选 `AUTH_CONFIG`/`OIDC_SERVICE` 计算 `authEnabled`；为避免测试未提供服务，使用可选注入（未配置时 503/403？AppModule 总提供）。
   - `GET /` list；`POST /` body 用 `CreateTenantBodySchema`（`tenantId` 非空 string）解析（非法 body 400），check platform admin 403，调用 create，返回 201 摘要；`POST /:tenantId/reset` body 可选 `includeRuns` boolean（zod 默认 false；非法 400），check admin，调用 reset，返回 200 摘要；捕获 `InvalidTenantIdError` -> 400。错误文案不泄露内部路径/密钥。
   - 新增 `server/src/tenants/index.ts` 导出；`api/index.ts` 与 `AppModule` 注册 Controller/providers：`TENANT_ADMIN_CONFIG`（`createTenantAdminConfig(process.env)`）、`TENANT_MANAGEMENT_SERVICE`（inject `TICKET_RUNTIME_SERVICE`、`TENANT_ADMIN_CONFIG`、optional `AUTH_CONFIG`，runtimeDir=`getDefaultRuntimeDir()`、seedDir=`getDefaultSeedDir()`、storageKind=`resolveRuntimeStoreKind(process.env)`、defaultTenantId='default'）。
   - 审计：`security.middleware.ts` 的 `AuditAction` 增加 `tenant.create`/`tenant.reset`；`routeAction` 映射 `POST /tenants` → `tenant.create`、`POST /tenants/:id/reset` → `tenant.reset`；401/403/429 仍优先。`api-security` 主规格不需要改（新增动作在租户管理规格中声明）。

6. **AuthConfig 租户列表**
   - `AuthConfig.tenantIds(): string[]` 返回所有条目 principal.tenantId 去重升序；现有认证行为不变。

7. **Web（`web/src/lib/api.ts`、`TenantManagementPanel.tsx`、`App.tsx`）**
   - `api.ts` 增加 `TenantSummary` 类型与 `listTenants()`, `createTenant(tenantId)`, `resetTenant(tenantId, includeRuns)`（`requestJson`，自动 401 通知）。
   - 新组件 `TenantManagementPanel`：props `{ onClose }`；挂载调用 `listTenants`；显示加载/错误/空态；表单输入 tenantId 创建（trim 非空、按钮 busy）；表格显示 tenantId、默认/当前徽章、initialized、storageKind、ticketCount、重置按钮（含 includeRuns 复选框）；创建/重置成功后重新加载；403 显示“仅平台管理员可管理租户”等中文提示；不打印 token。
   - `App.tsx`：state `showTenantManager`；header 中当 `principal?.role === 'admin'` 时显示“租户管理”按钮；在主体区域顶部渲染面板（可关闭），不影响现有状态/流逻辑；退出/401 时重置 `showTenantManager=false`。

8. **测试**
   - `tenant-admin-config.spec.ts`：默认空/解析/非法格式报错不泄露其他 env。
   - `tenant-management-service.spec.ts`：使用临时 runtimeDir + 真实 `TenantRuntimeRegistry`/`createTenantAwareTicketRuntimeService`（json）：list 包含 default/静态租户/当前租户；create 幂等不覆盖；reset 单租户不影响其他租户、includeRuns 语义、缓存刷新；平台管理员授权规则（本地/认证管理员/列表外/viewer/agent/非法格式）。
   - `api/tenants.spec.ts`：Nest TestingModule + controller/guard/service：本地模式 list 200、create 201、非法 tenantId 400、reset 200；认证模式未认证 401、非平台 admin 403、列入平台管理员 200；审计中间件记录 tenant.create/reset（可集成 `configureHttpSecurity` 验证或由 security 测试扩展 routeAction；至少验证 service/controller 行为）。
   - Web typecheck/build；现有 server/web/agents 测试全绿。

## Risks / Trade-offs

- [平台管理员为全局跨租户权限] → 仅环境变量显式配置且必须 `admin` 角色；默认认证启用时无人可管理，本地模式仅 `default/local` 自动允许；列表仅返回摘要计数不返回工单内容。
- [重置默认租户需重建缓存] → `TenantRuntimeRegistry.resetTenant` 删除缓存并由工厂重建；若外部自定义 runtime 无 resetTenant 则仅重置文件（测试/兼容路径），文档注明推荐使用真实 registry。
- [租户目录/缓存一致性] → reset 单租户目录不扫描子租户，避免误删；创建幂等不覆盖已有数据。

## Migration Plan

无数据迁移。未配置 `TRIAGELOOP_PLATFORM_ADMINS` 且启用认证时租户管理 API 仅返回 403（功能默认收紧）；本地模式无需配置即可使用。回退可移除 Controller/面板与 env，既有租户隔离不变。

## Open Questions

无。
