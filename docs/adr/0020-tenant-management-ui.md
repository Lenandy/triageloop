# ADR 0020：受控租户管理 API 与 Web 管理面板

- **状态**：Accepted
- **日期**：2026-12-23
- **关联变更**：`add-tenant-management-ui`

## 背景

`auth-multi-tenant` 提供按 tenantId 隔离的运行期目录与懒初始化，但运维只能手工删目录或使用 CLI，没有租户列表、创建或单租户重置入口；在认证、安全基线与 OIDC 登录完成后，需要补齐受平台管理员策略保护的租户管理 API 与 Web 面板，同时保持既有租户数据隔离与默认无认证本地模式兼容。

## 决策

1. **平台管理员策略（`server/src/tenants/tenant-admin-config.ts`）**
   - `TENANT_ADMIN_CONFIG`、`TenantAdminConfigError`、`createTenantAdminConfig(env)`：解析 `TRIAGELOOP_PLATFORM_ADMINS`（逗号分隔严格 `tenantId:userId`，tenantId 匹配 `TENANT_ID_PATTERN`，userId 非空且不含空白/`:`），重复去重；空/未设置得到空集合；非法格式抛错，消息含变量名且不含其他 env 值。
   - `isPlatformAdmin(principal, config, authEnabled)`：角色必须为 `admin`；认证未启用时仅允许本地默认 `default/local`；认证启用时要求 `${tenantId}:${userId}` 在集合中。未列入的平台管理员请求返回 403，未认证由既有 `AuthGuard` 返回 401。

2. **运行时核心辅助**
   - `server/src/infra/reset-runtime.ts` 导出 `resetRuntimeDataOnly(options)`（调用内部 `resetRuntimeDataInternal(options, false)`，只重置指定运行期目录，不扫描 `tenants/*`），既有 `resetRuntimeData` 语义不变。
   - `server/src/runtime/tenant-runtime-registry.ts`：
     - `defaultRuntime` 改为可变引用，`subscribeToTicketEvents` 使用最新默认 runtime；
     - 新增 `resetTenant(tenantId, resetFn)`：校验 tenantId → 删除该租户缓存 Promise → 执行 resetFn 重置目录 → 通过工厂重建运行时并写回缓存；默认租户同步更新 `defaultRuntime`；失败时恢复旧缓存 Promise 并抛错。核心 runtime 不依赖 infra，重置文件由调用方回调完成。
   - `AuthConfig.tenantIds()` 返回已配置静态 Token 条目的去重升序 tenantId 列表。

3. **租户管理服务（`server/src/tenants/tenant-management-service.ts`）**
   - `TENANT_MANAGEMENT_SERVICE`；摘要 `TenantSummary {tenantId,isDefault,isCurrent,initialized,storageKind,ticketCount}`。
   - 已知租户集合：`default`、当前 principal tenantId、`AuthConfig.tenantIds()`、`<runtimeDir>/tenants/*` 合法目录名；排序去重。
   - `initialized` 按存储类型检查 `<tenantDir>/tickets.json` 或 `triageloop.sqlite`；`ticketCount` 仅在 initialized 时经 runtime（`forTenant` 或默认）`listTickets().length` 获得；不返回其他租户工单内容。
   - `createTenant(tenantId, currentTenant)`：`assertValidTenantId` → `runtime.forTenant`（首次自动 seed，已有数据不覆盖，重复调用幂等）→ 摘要。
   - `resetTenant(tenantId, includeRuns, currentTenant)`：`assertValidTenantId` → 计算 tenantDir（default=base runtimeDir，其他=`<runtimeDir>/tenants/<id>`）→ 通过 `runtime.resetTenant` 重建缓存（无该方法时仅重置文件）并调用 `resetRuntimeDataOnly({all: includeRuns})` → 返回新摘要；不影响其他租户目录。
   - `assertPlatformAdmin(principal, authEnabled)` 抛 `TenantAdminForbiddenError`。

4. **API 与审计（`server/src/api/tenants.controller.ts`、`dto.ts`、`security.middleware.ts`）**
   - `@Controller('tenants') @UseGuards(RateLimitGuard, AuthGuard)`；`GET /tenants`、`POST /tenants`、`POST /tenants/:tenantId/reset`。
   - `CreateTenantBodySchema`（tenantId 非空 string）与 `ResetTenantBodySchema`（includeRuns 可选 boolean）经 `parseBodyWithSchema` 校验，非法返回 400；`InvalidTenantIdError` 映射 400；`TenantAdminForbiddenError` 映射 403；`authEnabled` 由可选注入的静态 `AUTH_CONFIG.enabled` 或 `OIDC_SERVICE.enabled` 计算；service 缺失返回 503。
   - `AuditAction` 增加 `tenant.create`/`tenant.reset`；安全中间件路由映射 `POST /tenants` → `tenant.create`、`POST /tenants/:id/reset` → `tenant.reset`（401/403/429 仍优先），审计字段既有且不含 body/token。
   - `AppModule` 提供 `TENANT_ADMIN_CONFIG`、`TENANT_MANAGEMENT_SERVICE`（注入 `TICKET_RUNTIME_SERVICE`、`TENANT_ADMIN_CONFIG`、`AUTH_CONFIG`，默认 runtimeDir/seedDir/storageKind）并注册 `TenantsController`；`api/index.ts`、`tenants/index.ts` 导出。

5. **Web（`web/src/lib/api.ts`、`TenantManagementPanel.tsx`、`App.tsx`）**
   - `api.ts` 增加 `TenantSummary` 类型与 `listTenants`、`createTenant`、`resetTenant`（复用 `requestJson`，401 仍触发全局未授权）。
   - `TenantManagementPanel`：挂载加载列表；输入 tenantId 初始化租户；表格展示 tenantId/默认/当前/初始化状态/存储/工单数/重置按钮（含“同时清空 runs/traces”复选框）；创建/重置后刷新；403 显示“仅平台管理员可管理租户”，400/其他错误中文提示；不打印任何 token。
   - `App.tsx`：`principal?.role === 'admin'` 时 header 显示“租户管理”按钮，面板渲染在 header 与主区之间；登录成功/退出/401 时关闭面板；不改变既有任务流逻辑。

6. **测试**
   - `tenant-admin-config.spec.ts`、`tenant-management-service.spec.ts`（真实临时 runtime + registry 验证列表/幂等创建/单租户重置隔离/默认租户重置/includeRuns 保留或清空 traces/缓存刷新/授权策略/resetRuntimeDataOnly）、`api/tenants.spec.ts`（本地/认证 401/403/200/201/400、幂等、重置、审计 `tenant.create`/`tenant.reset` 且不泄露 token）。

## 后果

- 本地与认证部署的 `admin` 可通过 API 与 Web 面板查看租户摘要、初始化租户与单租户重置；重置只影响目标租户目录并刷新运行时缓存，不破坏跨租户隔离；租户创建/重置写入既有审计。
- 平台管理员是跨租户全局权限，认证启用时默认无人可管理（需显式配置 `TRIAGELOOP_PLATFORM_ADMINS`）；列表仅返回摘要/ticketCount，不暴露其他租户工单内容。
- 本地 gitignored `.env.example` 已同步 `TRIAGELOOP_PLATFORM_ADMINS` 说明；用户按需填写 `.env`，未读取/提交 `.env`。
