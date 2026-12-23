# ADR 0012：可选 API Token 认证与基础多租户

- **状态**：Accepted
- **日期**：2026-12-23
- **关联变更**：`add-auth-multi-tenant`

## 背景

REST API 原先无认证，任何客户端可读写全部工单/审批/运行，且数据只有单一命名空间。需要在不破坏本地演示与既有单测（默认匿名）的前提下，提供可选的 API Token 认证、基础角色权限与租户隔离。

## 决策

1. **认证配置（`server/src/auth/auth-config.ts`）**
   - 环境变量 `TRIAGELOOP_AUTH_TOKENS` 为 JSON 数组，每项 `{token, tenantId, userId, role}`；未配置/空白 -> 认证关闭，principal 为 `{tenantId:'default', userId:'local', role:'admin'}`。
   - Zod 校验字段、角色（`admin|agent|viewer`）与 tenantId 正则 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`；非法 JSON/字段/角色/tenantId/重复 token 抛 `AuthConfigError`，消息包含环境变量名但**不插值 token/原始 env**。
   - 只保存 token 的 SHA-256 摘要；`authenticate` 对输入摘要后遍历全部条目 `timingSafeEqual`（不提前返回），命中返回 principal 副本。导出 `AUTH_CONFIG` 注入 token 与 `DEFAULT_LOCAL_PRINCIPAL`。
2. **Guard（`server/src/api/auth.guard.ts`）**
   - `@UseGuards(AuthGuard)` 加在 Tickets/Approvals/Runs 三个 Controller；`AuthGuard` 以 `@Optional() @Inject(AUTH_CONFIG)` 取配置，未配置/关闭时设置默认 principal 放行（兼容现有自定义 TestingModule 与本地模式）。
   - 提取 `Authorization: Bearer <token>`（忽略大小写）或 `X-API-Key`；无/错 token 抛 401（不暴露 token）；`viewer` 仅 GET/HEAD，且 `GET /tickets/:id/stream` 视为启动运行的写操作 -> 403；agent/admin 放行。`GET /health` 不在受保护 Controller 上，保持公开。
   - AppModule 提供 `AUTH_CONFIG = createAuthConfig(process.env)`。
3. **多租户（`server/src/runtime/tenant-runtime-registry.ts` + `app-runtime.ts`）**
   - 定义 `TicketRuntimeOperations` 接口（`TicketRuntimeService` 与 `TenantRuntimeRegistry` 均满足）；Controller 注入该接口，通过 `resolveTenantRuntime(this.runtime, getRequestTenantId(req))` 解析请求租户的运行时。
   - `TenantRuntimeRegistry` 缓存每个 tenantId 的 Promise（失败移除），直接方法委托默认租户；`assertValidTenantId` 拒绝非法/路径穿越 tenantId。
   - `createTenantAwareTicketRuntimeService`：默认租户使用 base `runtimeDir`；其他租户使用 `<runtimeDir>/tenants/<tenantId>`；首次访问非默认租户若对应 JSON/SQLite 运行期数据不存在，先 `resetRuntimeData` 用 seed 初始化。JSON 与 SQLite 模式都按目录隔离（tickets/approvals/runs/paused/sandbox/traces）。
   - 保持单 `TicketRuntimeService` 注入兼容：`resolveTenantRuntime` 在没有 `forTenant` 时原样返回（现有 API 测试与 CLI 不受影响）。
4. **重置（`reset-runtime.ts`）**
   - `resetRuntimeData` 内部递归处理 `runtimeDir/tenants/*` 目录（`all` 语义一致：默认保留 runs，`all:true` 清空；seed 在任何删除前校验）；`resetFiles` 汇总 base + tenants 文件。
5. **外部 Supervisor**
   - `agents/` 的 `TriageLoopApiClient` 支持可选 `apiToken`（env `TRIAGELOOP_API_TOKEN`，带 `Authorization: Bearer`），使启用认证后的服务端仍可被 SDK CLI 调用；不读取/输出 token。
6. **测试**
   - `auth/auth-config.spec.ts`：关闭模式、合法认证、非法 JSON/结构/角色/tenantId/重复 token 且错误不含 token。
   - `api/auth-multi-tenant.spec.ts`：401、Bearer 与 X-API-Key、viewer GET 200 / POST 403 / ticket stream 403、跨租户创建/列表/404 隔离、acme 租户目录自动初始化、非法 tenantId、无配置匿名兼容、reset 重置已有租户；AppModule 启用认证时 `/health` 仍公开且 `/tickets` 需 token。
   - `runtime/sqlite-runtime.spec.ts`：SQLite 模式下租户独立 `triageloop.sqlite` 与隔离；`runtime-api.spec.ts` 清理 `TRIAGELOOP_AUTH_TOKENS`/`TRIAGELOOP_RUNTIME_STORE` 环境。
   - `agents/test/supervisor.test.ts`：API client 携带 Bearer token、配置读取 `TRIAGELOOP_API_TOKEN`。

## 边界与限制

- 认证默认关闭：本地演示方便，但共享/生产环境**必须**显式设置 `TRIAGELOOP_AUTH_TOKENS`；文档已醒目标注。
- 静态不透明 token，无过期/刷新/轮换/限流；无 OAuth/OIDC/JWT、无登录页、无租户管理 API、无细粒度 RBAC（仅 viewer 只读 vs agent/admin 全量）。
- Web 工作台无登录 UI：启用认证后需通过反代注入 header 或后续扩展前端；MCP stdio 为本地只读进程，不经过 HTTP 认证。
- 多租户通过独立目录实现（天然覆盖所有 store/Trace/SSE），租户多时目录数增加；无跨租户查询/共享数据。
- `resetRuntimeData` 会重置所有已有租户目录，这是本地 reset 的预期语义。
