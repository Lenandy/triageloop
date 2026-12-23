# Tasks

## 1. 配置、核心辅助与租户管理服务

- [x] 1.1 新增 `server/src/tenants/tenant-admin-config.ts`（`TENANT_ADMIN_CONFIG`/`TenantAdminConfigError`/`createTenantAdminConfig`/`isPlatformAdmin`）与 `tenant-admin-config.spec.ts`：解析/校验 `TRIAGELOOP_PLATFORM_ADMINS`、本地模式 `default/local` 允许、认证模式仅列出的 `admin` 允许、非法配置报错不泄露其他值
- [x] 1.2 扩展 `server/src/infra/reset-runtime.ts`（`resetRuntimeDataOnly`，仅重置指定运行期目录）与 `server/src/runtime/tenant-runtime-registry.ts`（`resetTenant(tenantId, resetFn)` 清缓存、重置、重建并更新 default 引用）；`AuthConfig` 增加 `tenantIds()`；保持现有测试兼容
- [x] 1.3 新增 `server/src/tenants/tenant-management-service.ts` 与 `index.ts`：摘要列表（default/目录/静态租户/当前租户、initialized/storageKind/ticketCount）、幂等 create、单租户 reset（includeRuns、刷新缓存）、平台管理员校验；新增 `tenant-management-service.spec.ts` 覆盖真实临时 runtime 的创建/重复创建/重置隔离/缓存刷新/授权规则

## 2. API、审计与 Web 面板

- [x] 2.1 新增 `server/src/api/tenants.controller.ts`：`GET /tenants`、`POST /tenants`、`POST /tenants/:tenantId/reset`，Zod body 校验、平台管理员 403、未认证 401、非法 tenantId 400；`api/index.ts`、`app.module.ts` 装配 provider/controller
- [x] 2.2 扩展 `server/src/security/security.middleware.ts` 审计动作 `tenant.create`/`tenant.reset` 及路由映射；新增/更新 API 集成测试覆盖本地/认证管理员/未认证/非管理员/非法 tenantId/创建幂等/重置/审计记录不泄露敏感信息
- [x] 2.3 修改 `web/src/lib/api.ts`（`TenantSummary`、`listTenants`、`createTenant`、`resetTenant`），新增 `web/src/components/TenantManagementPanel.tsx`，在 `web/src/App.tsx` 管理员头部加入“租户管理”入口与面板开关/退出重置；更新本地 gitignored `.env.example` 增加 `TRIAGELOOP_PLATFORM_ADMINS` 说明（通知用户，不提交 `.env`）

## 3. 测试与门禁

- [x] 3.1 新增/更新单测与集成测试全部通过；`pnpm --dir server typecheck`/`lint`/`test`/`test:e2e`/`validate:data`/`check:boundaries`/`build`/`eval:agent`（FakeLlm 36 条 100%）；agents `typecheck`/`test`；web `typecheck`/`build`；`openspec validate add-tenant-management-ui --strict` 与 `openspec validate --specs --strict`

## 4. 文档、OCR 与归档

- [x] 4.1 新增 ADR 0020（平台管理员策略、租户摘要/创建/重置、缓存刷新、安全边界），更新 README 认证/租户管理说明、`docs/understanding-gates.md`、本地 `.env.example`
- [x] 4.2 执行 OCR delegation 审查（`ocr delegate preview/rule`，覆盖全部 reviewable files，人工复核 `*.spec.ts`/Markdown），修复 Critical/High，追加 `docs/ocr-review-log.md` S20 记录与 coverage
- [x] 4.3 最终门禁后提交、推送 main、确认 CI 四 job 绿；`openspec archive add-tenant-management-ui -y` 同步主规格并校验；提交归档、tag（`v0.14.0`）并推送；更新外部 HANDOFF
