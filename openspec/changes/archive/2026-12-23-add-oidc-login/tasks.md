# Tasks

## 1. OIDC 配置、客户端与会话存储

- [x] 1.1 新增 `server/src/auth/oidc-config.ts`：`OIDC_CONFIG`/`OidcConfigError`/`createOidcConfig(env)`，支持 issuer/clientId/clientSecret/redirect/post-login/scopes/claims/session TTL/cookie 配置校验与默认值，禁用/部分配置行为与不泄露 secret；新增 `oidc-config.spec.ts` 覆盖
- [x] 1.2 新增 `server/src/auth/oidc-client.ts`：discovery 缓存与校验、authorization URL + PKCE S256、token exchange、JWKS 缓存/刷新与 RS256 ID Token 验签（iss/aud/exp/nbf/nonce/sub）、角色/租户映射安全默认；新增 `oidc-client.spec.ts` 覆盖成功与各类失败
- [x] 1.3 新增 `server/src/auth/oidc-store.ts` 与 `oidc-service.ts`：不透明会话存储/TTL/撤销、一次性 pending state/nonce/code_verifier、Cookie 解析/序列化、`startLogin`/`completeLogin` 编排；导出 `auth/index.ts`

## 2. API、Guard 与 Web 集成

- [x] 2.1 新增 `server/src/api/oidc.controller.ts`：`GET /auth/oidc/status`、`GET /auth/oidc/login`（302 + state Cookie）、`GET /auth/oidc/callback`（校验、兑换、验签、会话 Cookie、302 或 400/401）、`POST /auth/logout`（204 撤销并清 Cookie）；禁用时 404；`api/index.ts`、`app.module.ts` 装配
- [x] 2.2 修改 `AUTH_CONFIG` 相关的 `AuthGuard` 与 `AuthController`：接受有效 OIDC 会话 Cookie（静态 Token 优先）、OIDC 启用时 `authEnabled=true`、无有效凭证 401、保持默认本地模式兼容；修改 `RateLimitGuard` 识别 OIDC 会话主体；更新现有测试保持通过
- [x] 2.3 修改 `web/src/lib/api.ts`、`web/src/components/AuthScreen.tsx`、`web/src/App.tsx`：OIDC 状态查询与登录入口链接、退出时调用 `/auth/logout`（尽力而为），不破坏 Token 登录/sessionStorage/SSE
- [x] 2.4 新增 OIDC API 集成测试（fake IdP fetch + 生成 RSA 密钥）：status/登录 302/PKCE/回调成功会话 Cookie/`/auth/me`/受保护 API/viewer 403/logout 204 后 401/state 重放与错误参数/无效 Token/静态 Token 与默认禁用兼容/限流主体；更新本地 `.env.example` OIDC 可选配置说明（通知用户，不提交 `.env`）

## 3. 测试与门禁

- [x] 3.1 各单测/集成测试通过；updated `auth-multi-tenant.spec.ts`/`security.spec.ts` 等既有测试全部通过
- [x] 3.2 运行并通过：server `typecheck`/`lint`/`test`/`test:e2e`/`validate:data`/`check:boundaries`/`build`/`eval:agent`（FakeLlm 36 条 100%）；agents `typecheck`/`test`；web `typecheck`/`build`；`openspec validate add-oidc-login --strict` 与 `openspec validate --specs --strict`

## 4. 文档、OCR 与归档

- [x] 4.1 新增 ADR 0019（OIDC 配置/流程/验签/会话/单实例边界），更新 README 认证与运行说明、`docs/understanding-gates.md`、本地 `.env.example`
- [x] 4.2 执行 OCR delegation 审查（`ocr delegate preview/rule`，覆盖全部 reviewable files，人工复核 `*.spec.ts`/Markdown），修复 Critical/High，追加 `docs/ocr-review-log.md` S19 记录与 coverage
- [x] 4.3 最终门禁后提交、推送 main、确认 CI 四 job 绿；`openspec archive add-oidc-login -y` 同步主规格并校验；提交归档、tag（`v0.13.0`）并推送；更新外部 HANDOFF
