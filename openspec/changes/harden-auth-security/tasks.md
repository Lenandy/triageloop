# Tasks

## 1. Token 过期与轮换

- [x] 1.1 在 `server/src/auth/auth-config.ts` 支持 `TRIAGELOOP_AUTH_TOKENS` 条目可选 `expiresAt`（合法 ISO 时间校验、过期 401/认证返回 undefined、同 principal 多 token 轮换、非法/重复配置仍抛 `AuthConfigError` 且不回显 token），并保持未设置 `expiresAt` 的兼容语义
- [x] 1.2 在 `server/src/auth/auth-config.spec.ts` 增加过期、未过期、轮换重叠、非法 `expiresAt`、重复 token 不泄露 token 的单元测试；通过 `pnpm --dir server test -- auth-config.spec.ts`

## 2. 安全配置、限流、CORS/响应头与审计

- [x] 2.1 新增 `server/src/security/security-config.ts` 与 `index.ts`：解析并校验 `TRIAGELOOP_RATE_LIMIT_MAX`、`TRIAGELOOP_RATE_LIMIT_WINDOW_MS`、`TRIAGELOOP_CORS_ORIGINS`、`TRIAGELOOP_AUDIT_LOG_PATH`，提供默认值与 `SecurityConfigError`（消息不含敏感值）
- [x] 2.2 新增 `server/src/security/rate-limit.guard.ts`：固定窗口按 principal/IP 限流、`Retry-After` 429、`/health` 与 OPTIONS 不计入、可选注入兼容既有测试；在 `TicketsController`/`ApprovalsController`/`RunsController`/`AuthController` 上以 `RateLimitGuard` 在 `AuthGuard` 之前启用
- [x] 2.3 新增 `server/src/security/security.middleware.ts` 与 `audit-log.ts`：统一安全响应头（含错误/SSE）、CORS 白名单与预检 204、关键操作 JSONL 审计（不记录 token/认证头/body/query，写失败不影响响应）；调整 `AuthGuard` 在 403 前设置 principal；在 `main.ts` 调用 `configureHttpSecurity`
- [x] 2.4 在 `server/src/app.module.ts` 与 `server/src/api/index.ts` 等完成 provider/导出装配，无新增依赖；更新本地 gitignored `.env.example` 增加可选安全配置说明（通知用户手动填写，不提交 `.env`）

## 3. 测试与门禁

- [x] 3.1 新增 `server/src/security/*.spec.ts` 及 API 集成测试，覆盖安全配置校验、限流 429/主体隔离/IP 回退/health 与 OPTIONS 不计入、CORS 白名单/非白名单/`*` 拒绝、安全响应头（正常、401、429、SSE）、审计 JSONL 动作与字段且不泄露 token/body、审计写失败不影响业务；覆盖 Token 过期 401 与轮换
- [x] 3.2 运行并通过：server `typecheck`/`lint`/`test`/`test:e2e`/`validate:data`/`check:boundaries`/`build`/`eval:agent`（FakeLlm 36 条 100%）；agents `typecheck`/`test`；web `typecheck`/`build`；`openspec validate harden-auth-security --strict` 与 `openspec validate --specs --strict`

## 4. 文档、OCR 与归档

- [x] 4.1 新增 ADR（Token 过期/轮换、限流、CORS/安全头、审计与单实例边界），更新 README 安全/运行说明、`docs/understanding-gates.md` 与本地 `.env.example`
- [x] 4.2 执行 OCR delegation 审查（`ocr delegate preview/rule`，覆盖全部 reviewable files，人工复核 `*.spec.ts`/Markdown），修复 Critical/High，追加 `docs/ocr-review-log.md` S18 记录与 coverage
- [ ] 4.3 最终门禁后提交、推送 main、确认 CI 四 job 绿；`openspec archive harden-auth-security -y` 同步主规格并校验；提交归档、tag（预计 `v0.12.0`）并推送；更新外部 HANDOFF
