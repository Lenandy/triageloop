# ADR 0022：NestJS 应用层模块整理

- **状态**：Accepted
- **日期**：2026-12-25
- **关联 change**：`refactor-nest-modules`
- **相关文档**：`docs/adr/0021-multi-page-console.md`

## 背景

`server/` 已经是 NestJS 12 模块化单体，但 `server/src/app.module.ts` 随着认证、OIDC、安全、租户、只读观测 API 等能力增加，逐渐变成一个约 200 行的大组合根：所有控制器、provider factory、路径与存储配置都堆在一起。`TicketsController`、`ApprovalsController`、`RunsController`、`OverviewController` 还重复了租户 runtime 解析与 `executeRuntimeCall(...)` 错误包装。

本次只整理 NestJS 适配层与组合根，不改变核心 `agent` / `tools` / `rag` / `llm` / `approvals` / `runs` / `tickets` / `runtime` 的模块边界，也不改变任何 API 路径、状态码、响应结构、提示词或持久化格式。

## 决策

1. **新增 `server/src/modules/` 作为 NestJS 应用层模块目录**
   - `RuntimeModule`：提供并导出 `RUNTIME_SETTINGS` 与 `TICKET_RUNTIME_SERVICE`；`createTenantAwareTicketRuntimeService` 仍使用 `allowUnconfiguredLlm: true`，未配置模型时服务可启动、运行接口仍映射为 503。
   - `SecurityModule`：提供并导出 `SECURITY_CONFIG`、`AUDIT_LOG`、`RateLimitGuard`；审计日志默认路径来自共享 `runtimeDir`。
   - `AuthModule`：提供并导出 `AUTH_CONFIG`、`OIDC_CONFIG`、`OIDC_SESSION_STORE`、`OIDC_SERVICE`。
   - `TenantModule`：依赖 `RuntimeModule` + `AuthModule`，提供并导出 `TENANT_ADMIN_CONFIG`、`TENANT_MANAGEMENT_SERVICE`。
   - `InsightsModule`：依赖 `RuntimeModule` + `AuthModule`，提供并导出 `EVALUATION_REPORT_SERVICE`、`KNOWLEDGE_SERVICE`、`SYSTEM_INFO_SERVICE`。
   - `ApiModule`：聚合全部业务控制器、`AuthGuard`、`TenantRuntimeResolver` 与全局 `ApiExceptionFilter`。
   - 模块文件不能放进 `runtime/` 等 core 目录，因为 `check:boundaries` 禁止 core 依赖 NestJS；统一放在 `modules/` 更清楚。

2. **`AppModule` 只做根装配**
   - 仅导入 6 个 feature modules，保留 `AppController` / `AppService` 作为 `/health` 根入口。
   - 依赖方向保持 `app → modules → api / auth / security / tenants / insights / composition → core`，`check:boundaries` 保持 0 cycle。

3. **组合根函数移到 `server/src/composition/app-runtime.ts`**
   - `createDefaultRuntimeOptions`、`createTenantAwareTicketRuntimeService`、`createDefaultRetriever`、`loadEnvFileIfPresent` 等纯 TypeScript 组合函数集中到 `composition/`，继续不依赖 NestJS。
   - 这样 `modules/` 可以引用组合根，而不会让顶层模块图出现 `app ↔ modules` 环；CLI 与测试同步更新 import 路径。
   - 这不是核心业务迁移：store、agent、tool、retriever 的创建逻辑完全不变。

4. **集中运行时配置：`RUNTIME_SETTINGS`**
   - 一次性解析 `env`、`projectRoot`、`runtimeDir`、`seedDir`、`docsDir`、`storageKind`，由 runtime / security / tenant / insights 共用。
   - 不引入 `@nestjs/config` 或新的依赖，保持现有显式 env 配置与 fail-fast 校验语义。

5. **抽取 `TenantRuntimeResolver`**
   - 注入 `TICKET_RUNTIME_SERVICE`，按当前请求 principal 的 tenantId 调用 `resolveTenantRuntime`。
   - 位于 `api/tenant-runtime.resolver.ts`，由 `ApiModule` 提供；tickets / approvals / runs / overview 控制器不再各自实现 `runtimeFor(req)`。

6. **全局 `ApiExceptionFilter` 统一领域错误映射**
   - `APP_FILTER` 注册在 `ApiModule`，复用原 `toHttpException` 映射：`RuntimeNotFoundError → 404`、`RuntimeConflictError → 409`、`ApprovalServiceError` / `AgentResumeError`、`LlmConfigError → 503`、`LlmProviderError → 502`、未知错误统一 500 且不泄露内部信息。
   - 控制器移除 `executeRuntimeCall` 包装；`TicketsController.streamTicket` 仍在 `startSseResponse` 之后保留显式 catch，把运行失败写成 `run_error` SSE 事件，避免 SSE 已发响应头后走 JSON 错误体。
   - 直接挂载控制器的测试补注册同一 filter，保证错误码断言仍覆盖真实映射路径。

7. **保持 `main.ts` 的安全中间件顺序**
   - `configureHttpSecurity` 继续在 `main.ts` 中 `NestFactory.create` 之后、`listen` 之前调用；CORS、OPTIONS 预检、安全响应头与 SSE 响应头的执行顺序不变。

## 影响

- `AppModule` 从大杂烩变为约 20 行 imports；业务控制器只保留参数解析、鉴权/角色检查与业务转发。
- 核心目录 `agent` / `tools` / `rag` / `llm` / `approvals` / `runs` / `tickets` / `runtime` / `concurrency` 仍不 import `@nestjs/*`、HTTP 框架或数据库驱动。
- 公共 API、SSE 事件协议、认证/OIDC/限流/审计行为、错误状态码与响应结构不变；无新增依赖、无数据迁移、无 `.env` 新变量。
- `pnpm --dir server test`、`test:e2e`、`typecheck`、`lint`、`check:boundaries`、`build` 与 `openspec validate --specs --strict` 全部通过。
