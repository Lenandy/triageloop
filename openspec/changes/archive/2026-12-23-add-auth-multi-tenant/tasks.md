# Tasks

## 1. 认证与 Guard

- [x] 1.1 `server/src/auth/auth-config.ts` + `index.ts`：Zod schema、`createAuthConfig`、`AuthConfig.authenticate`（sha256 + timingSafeEqual）、`AuthConfigError`、`AUTH_CONFIG`、`DEFAULT_LOCAL_PRINCIPAL`
- [x] 1.2 `server/src/api/auth.guard.ts`：Bearer/X-API-Key、401/403、viewer 只读（ticket stream 视为写）、default principal、`getRequestTenantId`；Controllers 加 `@UseGuards(AuthGuard)` 并按请求解析租户 runtime

## 2. 多租户与组合根

- [x] 2.1 `server/src/runtime/tenant-runtime-registry.ts`：`TenantRuntimeRegistry`/`forTenant`/`resolveTenantRuntime`/`assertValidTenantId`
- [x] 2.2 `app-runtime.ts`：`createTenantAwareTicketRuntimeService`（默认租户 base、其他 `tenants/<id>`、首次访问自动 seed 初始化）；`app.module.ts` 提供 `AUTH_CONFIG` 与租户感知 runtime
- [x] 2.3 `reset-runtime.ts`：递归重置 `tenants/*`（默认保留 runs、`all` 清空，seed 先校验）

## 3. 测试

- [x] 3.1 `auth/auth-config.spec.ts`：配置/认证/错误不泄露 token/重复与非法配置
- [x] 3.2 `api/auth-multi-tenant.spec.ts`：401、Bearer/X-API-Key、viewer 只读及 stream 403、跨租户隔离/404、新租户自动初始化、非法 tenantId、无配置兼容、reset 租户
- [x] 3.3 更新 `runtime-api.spec.ts` AppModule 环境清理；`pnpm --dir server typecheck`、`lint`、`test`、`test:e2e`、`validate:data`、`check:boundaries`、`build`、`eval:agent`

## 4. 文档与交付

- [x] 4.1 README“认证与多租户（可选）”章节 + ADR 0012
- [x] 4.2 全量门禁（含 `openspec validate add-auth-multi-tenant --strict`、web/agents 不回归）
- [x] 4.3 OCR delegation 审查、追加 `docs/ocr-review-log.md` 与 `docs/understanding-gates.md`，更新 HANDOFF
- [x] 4.4 提交推送、归档并同步主规格 `auth-multi-tenant`、打 tag（如 `v0.6.0`）
