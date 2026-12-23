# ADR 0019：可选 OIDC Authorization Code + PKCE 登录服务

- **状态**：Accepted
- **日期**：2026-12-23
- **关联变更**：`add-oidc-login`

## 背景

`auth-multi-tenant`、`auth-ui` 与 `harden-auth-security` 已提供静态 API Token（可选过期/轮换）、角色/租户隔离、Token 登录界面、限流、CORS/安全头与审计；用户已授权后续提供 OAuth/OIDC 登录服务，使企业可通过标准身份提供方登录而不把长期静态 Token 交给浏览器。本变更保持静态 Token 与默认无认证本地模式兼容，不引入第三方依赖，不实现 refresh token、多 provider、多实例会话共享或租户管理 UI。

## 决策

1. **配置（`server/src/auth/oidc-config.ts`）**
   - `createOidcConfig(env)`：仅当 `TRIAGELOOP_OIDC_ISSUER` 与 `TRIAGELOOP_OIDC_CLIENT_ID` 同时存在时启用；两者都空禁用；仅一个或非法值抛 `OidcConfigError`（含变量名，不含 client secret）。
   - 默认值：`TRIAGELOOP_OIDC_REDIRECT_URI=http://localhost:3000/auth/oidc/callback`、`TRIAGELOOP_OIDC_POST_LOGIN_REDIRECT=http://localhost:5173/`、`TRIAGELOOP_OIDC_SCOPES=openid profile email`（必须含 `openid`）、`TRIAGELOOP_OIDC_TENANT_CLAIM=tenant_id`、`TRIAGELOOP_OIDC_DEFAULT_TENANT=default`、`TRIAGELOOP_OIDC_ROLE_CLAIM=role`、`TRIAGELOOP_OIDC_SESSION_TTL_MS=28800000`（≥ 60000）、pending TTL 600000ms、`TRIAGELOOP_OIDC_COOKIE_NAME=triageloop_session`、`TRIAGELOOP_OIDC_COOKIE_SECURE` 默认回调 URL 为 https 时 true。
   - `TRIAGELOOP_OIDC_CLIENT_SECRET` 可选（机密客户端）；issuer 去除末尾 `/` 后必须为合法 http(s) URL；post-login 允许 `/` 开头相对路径；错误不回显 secret。

2. **OIDC 客户端（`server/src/auth/oidc-client.ts`）**
   - `OidcClient({config, fetchFn?, nowMs?})`：`discover()` 抓取 `${issuer}/.well-known/openid-configuration` 并校验 `issuer` 与 `authorization_endpoint`/`token_endpoint`/`jwks_uri` 为 http(s) URL，成功缓存、失败清除缓存；JWKS 缓存 5 分钟。
   - `buildAuthorizationUrl(pending)` 生成 `response_type=code`、`client_id`、`redirect_uri`、`scope`、`state`、`nonce`、`code_challenge`、`code_challenge_method=S256`。
   - `exchangeCode(code, codeVerifier)` POST 表单（`grant_type=authorization_code`、`code`、`redirect_uri`、`client_id`、`code_verifier`，有 secret 时附 `client_secret`），只返回 `id_token`，所有失败为通用 `OidcAuthError`，不回显响应体/秘密。
   - `verifyIdToken(idToken, expectedNonce)`：仅接受 `RS256`；按 `kid` 选择 RSA JWK（无 `kid` 仅单 key；未知 `kid` 强制刷新一次 JWKS），`createPublicKey({format:'jwk'})` + `crypto.verify('RSA-SHA256', ...)`；校验 `iss`、`aud` 包含 clientId、`exp > nowSec`、`nbf`（如存在）、`nonce`、`sub`。`mapOidcClaimsToPrincipal` 取 `sub` 为 userId、租户 claim 不合法时回退默认租户、角色仅接受 admin/agent/viewer（数组取最高权限），缺失/未知一律 `viewer`。

3. **会话与 pending（`server/src/auth/oidc-store.ts`）**
   - `OidcPendingStore`：`state`/`nonce`（24 字节）+ `code_verifier`（32 字节 base64url）+ S256 challenge，10 分钟 TTL，`consume` 一次性删除并检查过期。
   - `OidcSessionStore`：服务端不透明随机 token（32 字节 base64url）→ `{principal, expiresAt}`，TTL 默认 8 小时，`get` 过期即删，`revoke`/`clear`；单实例内存态，重启失效。
   - Cookie：`HttpOnly; SameSite=Lax; Path=/; Max-Age=...`（https/配置决定 `Secure`），`parseCookieValue`/`serializeCookie`；state Cookie 名为 `${cookieName}_oidc_state`。

4. **编排与 API（`oidc-service.ts` + `oidc.controller.ts`）**
   - `OidcService`：`startLogin()` 创建 pending + authorization URL + state Cookie；`completeLogin({code,state,cookieHeader})` 校验 state Cookie 与 query 一致 → 一次性 consume → exchange → verify → 映射 principal → 创建会话；`readSession(cookieHeader)`/`revokeSession`/`clear*Cookie`；未启用时 `startLogin/completeLogin` 抛 `OidcStateError`。
   - `OidcController`（`@Controller('auth')`，无类级 Guard）：`GET /auth/oidc/status` 公开 `{enabled}`；`GET /auth/oidc/login` 禁用 404，成功 302 + state Cookie + `Cache-Control: no-store`，发现失败 503 通用文案；`GET /auth/oidc/callback` 禁用 404，缺 code/state 或 provider error 400、state 错误 400、兑换/验签/映射失败 401，成功清 state Cookie + 设会话 Cookie + 302 到 post-login，失败均清 state Cookie 且不设会话 Cookie；`POST /auth/logout` 204 撤销当前会话并清会话 Cookie（禁用或无会话也幂等 204）。
   - 响应不包含 code/id_token/client secret/内部错误。

5. **Guard 与限流集成**
   - `AuthGuard` 注入可选 `OIDC_SERVICE`：启用条件为静态 `AUTH_CONFIG.enabled` 或 OIDC `enabled`；先尝试静态 Bearer/X-API-Key，失败/缺失再尝试 OIDC 会话 Cookie；都无则 401；成功设置 `req.auth` 后执行既有 viewer 只读检查；两者都未启用保持默认 `default/local/admin` 本地模式。静态 Token 合法时优先。
   - `AuthController.getMe` 的 `authEnabled` 为静态或 OIDC 启用任一；`RateLimitGuard.resolveKey` 在静态 token 之后解析 OIDC 会话 principal，仍失败按 IP 限流。所有新增依赖均 `@Optional()`，既有直接构造测试/自定义 TestingModule 不提供 provider 时行为不变。
   - `AppModule` 提供 `OIDC_CONFIG`、`OIDC_SESSION_STORE`、`OIDC_SERVICE`（默认 `globalThis.fetch`/`Date.now`）并注册 `OidcController`；`main.ts` 安全中间件已覆盖 `/auth*`。

6. **Web（`web/src/lib/api.ts`、`AuthScreen.tsx`、`App.tsx`）**
   - `fetchOidcStatus()` 查询 `/auth/oidc/status`（失败按禁用处理）；`AuthScreen` 挂载时查询，启用时显示 `使用 OIDC 登录` 链接到 `/auth/oidc/login`，保留 Token 输入与 sessionStorage 逻辑。
   - `logoutSession()` POST `/auth/logout` 忽略错误；`App.handleLogout` 先尽力调用，再清本地 token/SSE/业务状态回登录页。`/auth/me`、REST 与 SSE 默认同源 fetch 自动携带 HttpOnly Cookie，无需把会话 token 暴露给 JS。

## 后果

- 可通过标准 OIDC 提供方登录核心 API 与 Web 工作台，浏览器只持有 HttpOnly 会话 Cookie，静态 API Token 与默认本地模式继续可用；无新增依赖，使用 Node 内置 crypto 完成 RS256 验签与 PKCE。
- 会话/待完成登录/授权 state 均为单实例内存态（重启需重新登录），不支持 refresh token、动态注册、多 provider 或多实例共享；回调失败返回通用 JSON 400/401（不泄露细节）。
- 本地 gitignored `.env.example` 已加入 OIDC 可选配置说明；需启用时用户自行填写 `.env`，未读取/提交 `.env`。默认配置下 OIDC 禁用，现有测试与部署行为不变。
