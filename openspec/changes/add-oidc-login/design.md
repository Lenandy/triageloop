# Design

## Context

核心 API 已有静态 API Token（`auth-config.ts`）、Guard/角色/租户隔离、安全基线（限流/审计/安全头）与 Web Token 登录界面。本变更新增可选 OIDC Authorization Code + PKCE 登录，不引入第三方依赖（用 Node 内置 `fetch` 与 `node:crypto` 完成 discovery、JWKS RS256 验签与 PKCE），不改静态 Token 与默认无认证本地模式，不实现 refresh token、多 provider、多实例会话存储或租户管理 UI。

## Goals / Non-Goals

**Goals:**
- 配置驱动的通用 OIDC 登录：discovery、authorization/token/jwks 端点、PKCE S256、state/nonce 一次性校验、ID Token RS256 验签与 claims 校验。
- 服务端不透明会话 + HttpOnly/SameSite=Lax Cookie；`AuthGuard`/`RateLimitGuard`/`GET /auth/me` 与静态 Token 兼容集成；`POST /auth/logout` 幂等撤销。
- Web 登录界面在有 OIDC 时提供入口，退出时尽力调用 `/auth/logout`；失败/错误响应不回显敏感值。

**Non-Goals:**
- 资源服务器 OAuth scopes、refresh/offline token、会话持久化/多实例共享、动态客户端注册、部分 IdP 私有扩展。
- 租户管理 UI（后续独立 change）、Web 会话过期 UI 自动刷新（401 仍回登录页）。

## Decisions

1. **配置（`server/src/auth/oidc-config.ts`）**
   - `OIDC_CONFIG`、`OIDC_SESSION_STORE`、`OIDC_SERVICE` 注入 token；`OidcConfigError`。
   - 启用条件：`TRIAGELOOP_OIDC_ISSUER` 与 `TRIAGELOOP_OIDC_CLIENT_ID` 均存在；两者均空禁用；仅一个存在或校验失败抛错。默认值：`TRIAGELOOP_OIDC_REDIRECT_URI=http://localhost:3000/auth/oidc/callback`、`TRIAGELOOP_OIDC_POST_LOGIN_REDIRECT=http://localhost:5173/`、`TRIAGELOOP_OIDC_SCOPES=openid profile email`、`TRIAGELOOP_OIDC_TENANT_CLAIM=tenant_id`、`TRIAGELOOP_OIDC_DEFAULT_TENANT=default`、`TRIAGELOOP_OIDC_ROLE_CLAIM=role`、`TRIAGELOOP_OIDC_SESSION_TTL_MS=28800000`（正整数 ≥ 60000）、待完成登录 TTL 600000ms、`TRIAGELOOP_OIDC_COOKIE_NAME=triageloop_session`（`^[A-Za-z0-9_-]{1,64}$`）、`TRIAGELOOP_OIDC_COOKIE_SECURE` 可选 true/false（默认 `redirectUri` 为 https 时 true）。
   - issuer URL 去除末尾 `/` 后校验 `http(s)`；redirect/post-login 必须合法绝对 http(s) URL（post-login 也允许 `/` 开头相对路径）；错误消息含变量名，不含 `TRIAGELOOP_OIDC_CLIENT_SECRET` 值。

2. **OIDC 客户端（`server/src/auth/oidc-client.ts`）**
   - `OidcClient` 构造参数 `config`、可选 `fetchFn`、`nowMs`；`discover()` 获取并校验 `${issuer}/.well-known/openid-configuration`：`issuer` 必须等于配置 issuer，`authorization_endpoint`/`token_endpoint`/`jwks_uri` 必须为合法 http(s) URL；缓存 discovery 与 JWKS（5 分钟），并发去重。
   - `buildAuthorizationUrl(pending)` 使用 URL + searchParams：`response_type=code`, `client_id`, `redirect_uri`, `scope`, `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`。
   - `exchangeCode(code, codeVerifier)` POST `application/x-www-form-urlencoded` 到 `token_endpoint`（`grant_type=authorization_code`、`code`、`redirect_uri`、`client_id`、`code_verifier`，配置了 secret 时加入 `client_secret`），非 2xx/非 JSON/缺 `id_token` 抛通用错误；错误不包含响应体/秘密。
   - `verifyIdToken(idToken, expectedNonce)`：拆分三段 base64url JSON；仅接受 header `alg === 'RS256'`；按 `kid` 从 JWKS 选择 RSA JWK（未知 kid 强制刷新一次，仍无则失败）；`createPublicKey({key: jwk, format:'jwk'})` + `crypto.verify('RSA-SHA256', signingInput, key, signature)`；claims 校验 `iss === config.issuer`、`aud` 为字符串或数组包含 `clientId`、`exp` 数字且 `> nowSec`、`nonce === expectedNonce`、`sub` 非空字符串；`nbf` 如存在且为数字须 `<= nowSec`。返回 claims record。任何失败抛 `OidcAuthError`（通用消息，不泄露 token）。
   - 角色映射函数：claim 值字符串或字符串数组，取识别到最高权限（admin > agent > viewer），未知/缺失 → viewer；租户 claim 字符串且匹配 `TENANT_ID_PATTERN` 否则 `defaultTenant`；userId = `sub`（可选 `TRIAGELOOP_OIDC_USER_CLAIM` 默认 `sub`，若配置 claim 非法回退 `sub`）。主规格可简化不写 user claim；设计支持默认 sub 即可（不增加 env 避免复杂度）。

3. **会话与待完成登录（`server/src/auth/oidc-store.ts`）**
   - `OidcSessionStore`：`Map<token, {principal, expiresAt}>`，token = `randomBytes(32).toString('base64url')`；`create(principal, nowMs)`、`get(token, nowMs)`（过期即删）、`revoke(token)`；cap/清理过期条目；重启失效。
   - `OidcPendingStore`：`Map<state, {nonce, codeVerifier, expiresAt}>`；`create(nowMs)` 生成 state/verifier/challenge，`consume(state, nowMs)` 一次性删除并检查过期；定期清理。
   - Cookie 工具：`parseCookie(header, name)`、`serializeCookie(name, value, {maxAgeSeconds, secure})`（`HttpOnly; SameSite=Lax; Path=/; Max-Age=...` + `Secure`）；state Cookie 短 TTL 600s。

4. **服务编排（`server/src/auth/oidc-service.ts`）**
   - `OidcService` 组合 config/client/stores/now：`status()`、`startLogin()`（discover → pending.create → buildAuthorizationUrl → 返回 {url, stateCookie}）、`completeLogin({code,state,stateCookie})`（校验 stateCookie === state 且 pending.consume 成功 → exchange → verify → 映射 principal → session.create → 返回 {principal, sessionToken}）。失败抛 `OidcAuthError` 或 `OidcStateError`；不记录 code/token/secret。
   - 测试可注入 `fetchFn` 与 `nowMs`（AppModule 默认 `globalThis.fetch`/`Date.now`）。

5. **API 与 Guard 集成**
   - 新增 `server/src/api/oidc.controller.ts`：`@Controller('auth')` 无类级 AuthGuard；`GET oidc/status` 公开；`GET oidc/login` 与 `GET oidc/callback` 仅在 OIDC 启用时工作（禁用返回 404），login 302 + state Cookie（`Cache-Control: no-store`），callback 成功 302 到 post-login + 会话 Cookie，失败 400/401 JSON 清除 state Cookie 且无会话；`POST logout` 读取会话 Cookie 撤销并清除（204，即使无会话也 204）。
   - `AuthGuard` 增加可选注入 `OIDC_CONFIG`/`OIDC_SESSION_STORE`：认证启用判断为静态 `config.enabled` 或 OIDC `enabled`；先按原静态 Bearer/X-API-Key 认证，失败/缺失时尝试会话 Cookie 的有效会话；都没有则 401；认证成功设置 `req.auth` 后做 viewer 只读检查；静态 Token 优先。`AuthController.getMe` 的 `authEnabled` 为静态或 OIDC 启用任一，principal 仍来自 `getRequestPrincipal`。
   - `RateLimitGuard` 增加可选 `OIDC_CONFIG`/`OIDC_SESSION_STORE`：静态 token 解析失败后尝试会话 Cookie 得到 principal 作为限流 key，否则 IP；保持既有测试可选回退。
   - `AppModule` 提供 `OIDC_CONFIG`（`createOidcConfig(process.env)`）、`OIDC_SESSION_STORE`、`OIDC_SERVICE` 并注册 `OidcController`；`main.ts` 无需改动（安全中间件已覆盖 `/auth*`）；`api/index.ts` 导出。

6. **Web（`web/src/lib/api.ts`、`AuthScreen.tsx`、`App.tsx`）**
   - `api.ts` 增加 `fetchOidcStatus(): Promise<{enabled:boolean}>`（GET `/auth/oidc/status`，失败返回 disabled 语义由屏幕处理）与 `logoutSession(): Promise<void>`（POST `/auth/logout`，忽略错误，不触发 401 全局事件）。
   - `AuthScreen` 挂载时查询 OIDC 状态；`enabled` 时在 Token 表单上方/下方显示链接按钮 `href="/auth/oidc/login"`（新标签或当前页跳转，直接链接避免泄露任何 token）；文案说明 OIDC 可选。保留 Token 输入兼容。
   - `App.handleLogout` 先 `void logoutSession()`（不阻塞），再清本地 token/SSE/状态回登录页；`AuthBadge`/`fetchAuthMe` 无变化（cookie 自动随同源请求发送，默认 credentials same-origin）。

7. **测试**
   - `oidc-config.spec.ts`：默认禁用、部分配置报错不泄露 secret、URL/TTL/cookie/role/tenant 校验、默认值。
   - `oidc-client.spec.ts`：用 `generateKeyPairSync('rsa',{modulusLength:2048})` + 自签 JWT 构造 fake fetch；覆盖 discovery 校验、PKCE/authorization URL、code exchange 表单含 code_verifier/client_secret、JWKS RS256 验签成功、拒绝 `alg:none`/未知 kid/错误 iss/aud/exp/nonce/签名、角色与租户映射安全默认。
   - `oidc.spec.ts` 或 API 集成：Nest TestingModule + fake `OidcService`/真实 service+mock fetch，覆盖 status、login 302/state Cookie/PKCE、callback 成功设置会话 Cookie、`/auth/me` 与受保护 API 用 Cookie、viewer 403、logout 204 后 401、state 重放/缺失/错误参数 400/401、无 Cookie 不泄露；静态 Token 与 OIDC 并存兼容、默认无认证模式兼容、限流识别 OIDC 主体。
   - 更新 `auth-config.spec` 无需改；`security` 现有测试通过可选注入保持兼容。

## Risks / Trade-offs

- [自实现 OIDC 验签] → 仅支持 RS256 与标准 claims，严格拒绝 `none`/HS*，未知 kid 刷新一次；用内置 crypto，新增无依赖；通过 fake IdP 签名/JWKS 单测覆盖。
- [会话/state 内存态重启失效] → 明确单实例本地语义；重启后浏览器重新 OIDC 登录；多实例共享留存后续。
- [回调失败返回 JSON] → 浏览器直接看到通用 401；不泄露细节，后续可做错误页；Web 成功路径完整。
- [Cookie 跨端口/域名] → 默认 redirect_uri 指向 3000、post-login 指向 5173，cookie host 为 localhost 可被 web/proxy 复用；生产需配置同域 HTTPS 与 `TRIAGELOOP_OIDC_COOKIE_SECURE=true`。

## Migration Plan

无数据迁移。OIDC 默认禁用；启用只增加环境变量并重启。回退删除 OIDC 配置即可恢复静态 Token/本地模式（旧静态 token 与 API 行为不变）。

## Open Questions

无（默认假设已记录在配置默认值与设计决策中）。
