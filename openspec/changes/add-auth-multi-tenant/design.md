# Design: add-auth-multi-tenant

## Context

当前 REST Controller 直接注入单个 `TicketRuntimeService`，无认证/租户概念；数据在同一 runtimeDir。加分项要求基础认证与隔离，但不能破坏默认本地演示、现有 API 单测（自定义 TestingModule 未提供认证）和 CLI/Agent。采用“认证可选 + 每租户独立 runtimeDir + Controller 解析”的方案：安全默认由环境变量显式启用，认证关闭时行为与之前一致；多租户通过目录隔离复用全部现有 JSON/SQLite/Sandbox/Trace 实现，不改核心数据契约/状态机。

## Goals / Non-Goals

**Goals**：`TRIAGELOOP_AUTH_TOKENS` Token 认证（Bearer/X-API-Key、摘要恒定时间比较、错误不泄露 token）；`admin/agent/viewer` 基本角色；每租户独立 runtimeDir（默认租户用 base，其他用 `tenants/<tenantId>`）、懒初始化、自动 reset 覆盖租户；Controller 全链路（含 SSE/审批/恢复）按租户解析；默认无认证兼容；JSON/SQLite 都支持。

**Non-Goals**：OAuth/OIDC/JWT、登录页、用户/密码管理、租户管理 API、细粒度 RBAC、跨租户共享、速率限制、MCP 认证、Web 登录 UI、分布式多实例会话。

## Decisions

1. **认证模块 `server/src/auth/`**
   - `auth-config.ts`：`AuthRole = 'admin'|'agent'|'viewer'`；`AuthPrincipal = {tenantId,userId,role}`；`AuthConfigError`；Zod schema 校验 `TRIAGELOOP_AUTH_TOKENS`（数组元素 `{token: string.min(1), tenantId, userId, role}`，tenantId 正则 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`）。空白/缺失 -> `{enabled:false}`；非空解析失败/重复 token 摘要 -> `AuthConfigError('Invalid TRIAGELOOP_AUTH_TOKENS: ...')`，错误不插值 token/原始 env。
   - `AuthConfig` 保存 `tokenDigest`（sha256 Buffer）与 principal；`authenticate(token)` 对输入 sha256 后遍历全部条目 `timingSafeEqual`，命中返回 principal 副本，不提前返回；不暴露 token。
   - 导出 `AUTH_CONFIG = 'TRIAGELOOP_AUTH_CONFIG'`、`DEFAULT_LOCAL_PRINCIPAL = {tenantId:'default', userId:'local', role:'admin'}`。
2. **Guard `server/src/api/auth.guard.ts`**
   - `@Injectable() AuthGuard implements CanActivate`，构造 `@Optional() @Inject(AUTH_CONFIG) config?: AuthConfig`；无 config 或 `enabled=false` 时设置 `req.auth = DEFAULT_LOCAL_PRINCIPAL` 并放行（兼容现有自定义 TestingModule/本地运行）。
   - 启用时解析 header：`Authorization: Bearer <token>`（忽略大小写）或 `x-api-key`；无效/缺失抛 `UnauthorizedException('Missing or invalid API token')`；认证成功设置 `req.auth`。
   - 角色：`viewer` 仅 GET/HEAD，且 `GET /tickets/:id/stream` 视为写操作 -> `ForbiddenException('Viewer role is read-only')`；agent/admin 放行。`/health` 不在受保护 Controller 上，保持公开。
   - Controller 类级 `@UseGuards(AuthGuard)`；导出 `getRequestTenantId(req)` 读取 `req.auth?.tenantId ?? 'default'`。
   - AppModule 提供 `AUTH_CONFIG` 用 `createAuthConfig(process.env)`；测试可覆盖 provider。
3. **多租户运行期 `server/src/runtime/tenant-runtime-registry.ts`**
   - `TenantRuntimeRegistry implements TicketRuntimeService`（直接方法委托默认租户，保持旧调用兼容）+ `forTenant(tenantId): Promise<TicketRuntimeService>`；Map 缓存 Promise，加载失败删除缓存。构造参数 `{defaultTenantId, defaultRuntime, createRuntime}`。
   - `resolveTenantRuntime(runtime, tenantId)`：若 `runtime` 有 `forTenant` 函数则调用，否则原样返回（兼容单服务测试/CLI）。
   - tenantId 校验 `assertValidTenantId`（同正则，拒绝 `.`/`..`/空/路径分隔符）。
   - `createTenantAwareTicketRuntimeService(options)`（app-runtime）：计算 base runtimeDir；默认租户直接用 base；非默认目录 `join(runtimeDir,'tenants',tenantId)`。首次创建非默认租户时若 JSON `tickets.json`（或 sqlite 模式 `triageloop.sqlite`）不存在，调用 `resetRuntimeData({runtimeDir: tenantDir, seedDir, all:false})` 自动初始化，再调用 `createDefaultTicketRuntimeService`（同一 env/runtimeStore/seed/docs/llm/retriever 等选项）。默认租户保持既有需先 reset 语义（AppModule 测试仍 503 LLM）。
   - AppModule `TICKET_RUNTIME_SERVICE` 改为 `createTenantAwareTicketRuntimeService({allowUnconfiguredLlm:true})`。
4. **Controller 集成**
   - Tickets/Approvals/Runs 所有 handler 增加 `@Req() req`，先 `const runtime = await executeRuntimeCall(() => resolveTenantRuntime(this.runtime, getRequestTenantId(req)))`，再调用该方法原有 `runtime.*`；SSE `subscribeToTicketEvents` 与 `runTicket/getTicket/getRun` 使用同一租户 runtime。响应/错误映射不变。
5. **重置**
   - `resetRuntimeData` 递归处理 `runtimeDir/tenants/*` 子目录（内部 helper 避免无限递归）：默认/`all` 语义对每个租户一致；`all:true` 先删 base 再重建，tenants 消失；`resetFiles` 汇总；seed 验证在任何删除前完成，保持失败不破坏数据。
6. **测试**
   - `auth/auth-config.spec.ts`：空白关闭、合法解析/认证、无效 token、非法 JSON/字段/角色/tenantId/重复 token 错误不含 token。
   - `api/auth-multi-tenant.spec.ts`：用 `createTenantAwareTicketRuntimeService` + `AUTH_CONFIG` 构建 TestingModule（controllers + providers）：401 无/错 token、Bearer 与 X-API-Key 成功、viewer GET 200 / POST 403 / ticket stream 403、acme 创建工单 beta 不可见且 GET 404、租户目录自动初始化、非法 tenantId 拒绝、无 AUTH_CONFIG 仍匿名工作、reset 清租户数据。
   - 更新 `runtime-api.spec.ts` AppModule 测试环境清理 `TRIAGELOOP_AUTH_TOKENS`；现有测试应全部保持通过。
7. **文档**：README 增加“认证与多租户（可选）”章节（env JSON 示例、角色、curl、目录/限制、默认关闭）；ADR 0012。

## Risks / Trade-offs

- 认证默认关闭以保持本地演示与测试兼容；生产/共享环境必须显式配置 `TRIAGELOOP_AUTH_TOKENS`（文档醒目标注）。
- 多租户用目录隔离而非行级 tenantId：实现简单、天然覆盖所有 store/Trace/SSE，但租户数量大时目录增多；无跨租户查询/共享。
- `resetRuntimeData` 会重置所有已有租户目录（符合本地 reset 语义）；`--all` 清空也是预期。
- Web 工作台无登录 UI：启用认证后需通过反代注入 header 或扩展前端；文档说明。Token 为静态不透明令牌，无过期/轮换/限流。

## Migration Plan

无数据迁移；默认行为不变。启用：在 `.env` 设置 `TRIAGELOOP_AUTH_TOKENS`（JSON 数组）并重启服务；已有默认数据仍在 base runtimeDir，新租户首次访问自动初始化。回滚删除该环境变量即恢复无认证本地模式。

## Open Questions

无。
