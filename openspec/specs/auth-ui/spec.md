# auth-ui Specification

## Purpose

为核心 API 与 agents Supervisor 增加 Web 端认证体验：Token 登录、身份展示、退出、401 重新登录、所有 REST/SSE 携带 Bearer，同时保持无认证本地模式兼容。

## Requirements

### Requirement: 当前身份查询接口

系统 SHALL 提供受 `AuthGuard` 保护的 `GET /auth/me`，返回 `{ authEnabled: boolean, principal: { tenantId, userId, role } }`；认证关闭时 MUST 返回默认 local principal（`default/local/admin`）且 `authEnabled=false`；认证启用且缺失/无效 token 时 MUST 返回 401；有效 token MUST 返回对应 principal 且 `authEnabled=true`，错误不得回显 token。

#### Scenario: 无认证模式

- **WHEN** 未配置 `TRIAGELOOP_AUTH_TOKENS` 请求 `GET /auth/me`
- **THEN** 返回 200，`authEnabled=false`，principal 为 `default/local/admin`

#### Scenario: 认证启用

- **WHEN** 配置 token 后无 token 或错误 token 请求 `GET /auth/me`，以及带有效 `Authorization: Bearer` 请求
- **THEN** 无/错 token 返回 401；有效 token 返回 200 与对应 tenant/user/role 的 principal

### Requirement: Web Token 登录与身份管理

Web 工作台 SHALL 在启动时查询 `/auth/me`：认证关闭时直接进入本地模式；认证启用且无有效 token 时显示 Token 登录界面，用户提交 token 后 MUST 经 `/auth/me` 校验，成功保存到 `sessionStorage` 并进入工作台，失败显示错误且不输出 token。登录后 SHALL 显示当前 `tenantId/userId/role` 与退出按钮；退出 MUST 清除本 tab token 并返回登录界面（认证启用时）。核心 REST 与核心工单 SSE MUST 携带 `Authorization: Bearer <coreToken>`；核心 SSE MUST 从 `EventSource` 改为 fetch 流式读取以支持 header，同时保留 `run_started`/`trace`/`result`/`run_error` 行为与停止/断开清理；任意 401 MUST 触发重新登录提示。

#### Scenario: 登录、使用与退出

- **WHEN** 认证启用，用户在登录界面输入有效 Core API Token
- **THEN** `/auth/me` 200 后进入工作台，右上角显示 tenant/user/role；后续 `/tickets` 与 `/tickets/:id/stream` 请求均带 Bearer 且正常；点击退出后清除 token 并回到登录界面

#### Scenario: 无效 token 与 401 重新登录

- **WHEN** 登录输入错误 token，或使用中 token 失效返回 401
- **THEN** 显示中文错误提示并回到/保持登录界面；不泄露 token 值；不自动重试循环

#### Scenario: 无认证模式兼容

- **WHEN** 未配置 `TRIAGELOOP_AUTH_TOKENS` 打开 Web 工作台
- **THEN** 不需要登录直接进入工作台，显示本地模式，不发送 Authorization；既有工单/审批/SSE 功能保持正常

### Requirement: Supervisor Token 与文档

Supervisor 聊天面板 SHALL 提供可选 `AGENTS_HTTP_TOKEN` 输入（保存于 `sessionStorage`，与 core token 分开），`/api/agents/chat/stream` 与审批 POST MUST 在已填写时携带 `Authorization: Bearer`；未填写时保持原有本地无 token 行为。README/ADR MUST 说明 Core API Token 与 Agents HTTP Token 的区别、Web 登录/退出/401 行为、无认证兼容及限制（静态 token、无 OAuth/OIDC/登录服务端）。

#### Scenario: Supervisor Token

- **WHEN** `AGENTS_HTTP_TOKEN` 启用，用户在 Supervisor 面板填写 token 并发送消息/审批
- **THEN** chat stream 与 approval POST 带 Bearer；未填写时请求不携带 Authorization；401 显示错误且不泄露 token

#### Scenario: 前端门禁

- **WHEN** 运行 `pnpm --dir web typecheck` 与 `pnpm --dir web build`
- **THEN** 通过且不新增第三方依赖；工作台现有功能不回归
