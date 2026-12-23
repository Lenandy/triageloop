# Proposal

## Why

当前核心 API 只有静态 API Token（Bearer/X-API-Key）与 Web 手工粘贴 Token 登录；用户已授权后续提供 OAuth/OIDC 登录服务，以便接入企业身份提供方而不把长期静态 Token 交给浏览器。本次在保持静态 Token、默认无认证本地模式兼容的前提下，增加可选的 OIDC Authorization Code + PKCE 登录、HttpOnly 会话与 Web 登录入口。

## What Changes

- **可选 OIDC 配置**：仅当同时设置 `TRIAGELOOP_OIDC_ISSUER` 与 `TRIAGELOOP_OIDC_CLIENT_ID` 时启用；支持 `TRIAGELOOP_OIDC_CLIENT_SECRET`（可选机密客户端）、`TRIAGELOOP_OIDC_REDIRECT_URI`、`TRIAGELOOP_OIDC_POST_LOGIN_REDIRECT`、`TRIAGELOOP_OIDC_SCOPES`、`TRIAGELOOP_OIDC_TENANT_CLAIM`、`TRIAGELOOP_OIDC_DEFAULT_TENANT`、`TRIAGELOOP_OIDC_ROLE_CLAIM`、`TRIAGELOOP_OIDC_SESSION_TTL_MS`、`TRIAGELOOP_OIDC_COOKIE_NAME`、`TRIAGELOOP_OIDC_COOKIE_SECURE`。配置不完整/非法抛 `OidcConfigError`（含变量名，不含 client secret）。
- **授权码 + PKCE 登录流程**：
  - `GET /auth/oidc/status` 公开返回 `{ enabled: boolean }`；
  - `GET /auth/oidc/login` 生成一次性 `state`、`nonce`、PKCE `code_verifier/challenge(S256)` 与短时 `state` Cookie，302 跳转到提供方 `authorization_endpoint`；
  - `GET /auth/oidc/callback` 校验 state Cookie 与一次性 state，向 `token_endpoint` 兑换授权码，按 OIDC discovery + JWKS 验证 ID Token（仅 `RS256`，校验 `iss/aud/exp/nonce/sub`），把 claims 映射为 `{tenantId, userId, role}`，创建服务端会话并设置 HttpOnly/SameSite=Lax 会话 Cookie，302 跳转 `TRIAGELOOP_OIDC_POST_LOGIN_REDIRECT`；失败统一 400/401 且不回显授权码、Token、client secret 或内部细节。
  - `POST /auth/logout` 幂等撤销当前会话并清除 Cookie。
- **认证集成**：`AuthGuard` 在静态 Token 之外接受有效的 OIDC 会话 Cookie，`GET /auth/me` 返回对应用户；静态 Token 仍可用；OIDC 与静态 Token 都未配置时保持默认无认证本地模式；`RateLimitGuard` 能按 OIDC 会话主体限流。会话与待完成登录 state 为单实例内存态（重启失效），多实例共享不在本次范围。
- **Web 登录入口**：认证界面在 OIDC 启用时显示“使用 OIDC 登录”链接（跳转 `/auth/oidc/login`）；退出时调用 `/auth/logout` 尽力清除服务端会话；Token 登录、`sessionStorage` 与 SSE 行为保持兼容。
- **配置与安全边界**：不新增第三方依赖；不读取/提交 `.env`；本地 `.env.example` 同步说明并通知用户手动填写。非目标：OAuth 资源服务器/第三方 API 代理、多 provider、refresh token、多实例会话存储、租户管理 UI。

## Capabilities

### New Capabilities

- `oidc-login`：可选 OIDC Authorization Code + PKCE 登录服务、ID Token 校验、会话 Cookie/退出、AuthGuard/RateLimitGuard 集成与 Web 登录入口。

### Modified Capabilities

（无；现有 `auth-multi-tenant` 静态 Token 与默认本地模式语义保持不变，OIDC 作为新增认证路径由 `oidc-login` 规格约束。）

## Impact

- 代码：`server/src/auth/` 新增 OIDC 配置/客户端/会话与服务，`server/src/api/oidc.controller.ts`（新增）与 `AuthController`/`AuthGuard`/`RateLimitGuard` 集成，`server/src/app.module.ts` 装配；`web/src/lib/api.ts`、`web/src/components/AuthScreen.tsx`、`web/src/App.tsx` 增加 OIDC 入口与登出调用。
- 配置/文档：新增 OIDC 相关可选环境变量（本地 `.env.example`）；新增 ADR 0019、README、OCR 审查记录、理解关与 OpenSpec 主规格；无数据库结构变更。
