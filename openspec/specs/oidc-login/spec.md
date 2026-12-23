# oidc-login Specification

## Purpose

为 TriageLoop 核心 API 与 Web 工作台提供可选的 OIDC Authorization Code + PKCE 登录服务：通过标准 discovery/JWKS 验证身份、建立 HttpOnly 会话 Cookie、支持退出，并与现有静态 API Token 和本地无认证模式兼容。

## Requirements

### Requirement: OIDC 配置与默认关闭兼容

系统 SHALL 仅在同时配置 `TRIAGELOOP_OIDC_ISSUER` 与 `TRIAGELOOP_OIDC_CLIENT_ID` 时启用 OIDC；两者都未配置时保持禁用且不改变静态 Token/默认无认证行为。issuer、回调与登录后跳转地址 MUST 为合法 `http(s)` URL，TTL/cookie 名/claim 等可选配置 MUST 校验合法；只配置一项或非法值 MUST 抛 `OidcConfigError`，消息含变量名且 MUST NOT 回显 client secret 或 Token。

#### Scenario: 默认禁用与部分配置报错

- **WHEN** 未设置 OIDC 变量，或只设置 `TRIAGELOOP_OIDC_ISSUER` 未设置 `TRIAGELOOP_OIDC_CLIENT_ID`
- **THEN** 前者 OIDC 禁用且 `/auth/oidc/status` 返回 `{enabled:false}`、现有认证行为不变；后者抛出 `OidcConfigError` 且消息包含缺失变量名、不包含 client secret

#### Scenario: 非法配置快速失败

- **WHEN** issuer/redirect/post-login URL 非法，或 TTL 非正整数、cookie 名称非法
- **THEN** 抛出 `OidcConfigError`，消息包含对应变量名且不泄露密钥值

### Requirement: Authorization Code + PKCE 登录发起

当 OIDC 启用时，`GET /auth/oidc/login` SHALL 生成一次性 `state`、`nonce` 与 PKCE `code_verifier`/`S256 code_challenge`，设置仅本次登录有效的 `HttpOnly`/`SameSite=Lax` state Cookie，并 302 跳转到提供方 `authorization_endpoint`，参数包含 `response_type=code`、`client_id`、`redirect_uri`、`scope`、`state`、`nonce`、`code_challenge`、`code_challenge_method=S256`。`GET /auth/oidc/status` SHALL 公开返回 `{enabled: boolean}`。

#### Scenario: 发起登录跳转

- **WHEN** OIDC 启用时请求 `GET /auth/oidc/login`
- **THEN** 返回 302 到提供方授权地址并携带 code/PKCE/state/nonce 参数与 state Cookie；`GET /auth/oidc/status` 返回 `{enabled:true}`

#### Scenario: OIDC 禁用时端点不可用

- **WHEN** OIDC 未配置时请求 `/auth/oidc/login` 或 `/auth/oidc/callback`
- **THEN** 返回 404，不发起外部跳转

### Requirement: OIDC 回调与 ID Token 校验

`GET /auth/oidc/callback` SHALL 校验 state Cookie 与 query state 一致、未过期且一次性，向 `token_endpoint` 兑换授权码，并通过 discovery/JWKS 验证 ID Token：仅接受 `RS256`、校验 `iss`、`aud`（含 client_id）、`exp`、`nonce` 与 `sub`；通过后创建会话 Cookie 并 302 到登录后地址。state 不匹配/重放/过期、兑换失败、缺少 code 或提供方 error、Token 校验失败 MUST 返回 400/401、不得设置会话 Cookie，且响应/日志 MUST NOT 回显授权码、ID Token、client secret 或内部细节。

#### Scenario: 完整登录成功

- **WHEN** 按提供方流程访问 `/auth/oidc/login`，随后携带合法 `code`、`state` 与 state Cookie 访问 `/auth/oidc/callback`
- **THEN** 回调向 token endpoint 发送匹配 PKCE 的 `code_verifier`，验证 ID Token 后 302 到登录后地址并设置会话 Cookie

#### Scenario: state 重放与 Token 校验失败被拒绝

- **WHEN** 回调缺少/篡改 state、重复使用已消费 state，或 ID Token 的签名/`iss`/`aud`/`exp`/`nonce` 任一不合法
- **THEN** 返回 400 或 401、不设置会话 Cookie，且响应不包含授权码、ID Token 或 client secret

#### Scenario: 外部错误参数安全处理

- **WHEN** 回调携带提供方返回的 `error` 参数或缺少 `code`
- **THEN** 返回 400/401 且不创建会话、不泄露内部细节

### Requirement: OIDC 会话、退出与认证集成

系统 SHALL 将会话保存为服务端不透明随机 Token（带 TTL，默认 8 小时，重启失效），浏览器仅持有 `HttpOnly` 会话 Cookie。`AuthGuard` MUST 接受有效 OIDC 会话 Cookie，并把 principal 注入请求；静态 Bearer/X-API-Key 与 Cookie 并存时静态 Token 优先；无有效凭证 MUST 401。OIDC 启用时 `GET /auth/me` MUST 返回 `authEnabled=true` 与当前 principal；`POST /auth/logout` SHALL 幂等撤销会话并清除 Cookie（204），之后旧 Cookie 请求 MUST 401；限流 MUST 将 OIDC 会话主体作为 principal。

#### Scenario: 会话访问与退出

- **WHEN** 用户通过 OIDC 回调获得会话 Cookie，访问受保护 API，然后调用 `POST /auth/logout` 并再次访问
- **THEN** 登出前 `GET /auth/me` 返回映射 principal 且受保护 API 正常授权/限流；登出返回 204 并清除 Cookie；登出后同一 Cookie 请求返回 401

#### Scenario: 静态 Token 与本地模式兼容

- **WHEN** 未启用 OIDC、仅启用静态 Token，或静态 Token 与 OIDC 同时启用
- **THEN** 原有 Bearer/X-API-Key、默认本地无认证模式与 `/auth/me` 响应结构保持兼容，OIDC Cookie 不影响合法静态 Token 认证

### Requirement: OIDC 角色与租户映射安全默认

系统 SHALL 将 ID Token 的 `sub` 映射为 `userId`，从配置的租户/角色 claim 映射 `tenantId` 与 `role`；角色仅接受 `admin`/`agent`/`viewer`（数组时取识别到的最高权限），缺失或未知角色 MUST 映射为最低权限 `viewer`；租户 claim 缺失或不匹配合法 tenantId 时 MUST 回退到配置的默认合法租户。

#### Scenario: 角色与租户映射安全默认

- **WHEN** ID Token 缺少角色 claim、角色未知或不含租户 claim
- **THEN** principal 映射为 `viewer` 角色与配置的默认合法租户；管理员/代理角色必须由受信 claim 明确给出

### Requirement: Web OIDC 登录入口与登出

Web 工作台 SHALL 查询 `GET /auth/oidc/status`，当 OIDC 启用时在登录界面显示“使用 OIDC 登录”入口并跳转 `/auth/oidc/login`，同时保留静态 Token 输入；点击退出时 SHALL 尽力调用 `POST /auth/logout` 清理服务端会话（失败不阻塞前端清理 `sessionStorage` 与返回登录页）。未启用 OIDC 时保持现有 Token 登录行为，不泄露任何 token/secret。

#### Scenario: OIDC 启用显示入口

- **WHEN** OIDC 状态接口返回 `{enabled:true}` 时打开 Web 登录界面
- **THEN** 登录界面显示 OIDC 登录链接指向 `/auth/oidc/login` 并保留 Token 输入；点击退出调用 `/auth/logout` 后清理本地登录态
