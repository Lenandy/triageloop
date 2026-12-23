# ADR 0016：Web Token 登录与认证体验

- **状态**：Accepted
- **日期**：2026-12-23
- **关联变更**：`add-auth-ui`

## 背景

后端已有可选 API Token 认证（`TRIAGELOOP_AUTH_TOKENS`）并保护 `/tickets*`、`/approvals*`、`/runs*`，supervisor 也有独立 `AGENTS_HTTP_TOKEN`；但 Web 工作台没有登录界面，`fetch` 与 `EventSource` 不会带 Authorization header。启用认证后浏览器无法使用；需要最小完整的 Web 认证体验，同时不破坏默认无认证本地模式。

## 决策

1. **身份接口**
   - 新增 `GET /auth/me`（`@UseGuards(AuthGuard)`）：返回 `{ authEnabled, principal: { tenantId, userId, role } }`。
   - 认证关闭（无 config）时 `AuthGuard` 设置默认 local principal，返回 `authEnabled=false`；启用后无/错 token 返回 401，有效 token 返回对应用户；不泄露 token。
   - 在 `api/index.ts`、`app.module.ts` 注册；`auth-multi-tenant.spec.ts` 覆盖本地模式、401、agent/viewer token 返回 principal。
2. **Web 认证状态与存储（前端由 Kimi K3.2 Flash 子 agent 实现，主 agent 审阅）**
   - `web/src/lib/auth.ts`：core token 与 agents token 分开保存在 `sessionStorage`（当前 tab 有效，不写 localStorage）；提供 auth header helper 与 `triageloop:unauthorized` 事件通知；token 不打印/不写入错误文案。
   - `api.ts`：导出 `readErrorMessage`，新增 `fetchAuthMe()`；`requestJson` 合并 `coreAuthHeaders()`；401 触发未授权通知并抛 `ApiError`；`fetchHealth` 保持公开。
   - `sse.ts`：核心工单 SSE 从 `EventSource` 改为 `fetch + ReadableStream` 解析 SSE：带 `Accept: text/event-stream` + `Authorization`，保留 `run_started`/`trace`/`result`/`run_error` 回调、result/run_error 后结束、用户 `close()` abort 不误报、非 2xx/401 错误处理；不自动重试。
   - `agentsSse.ts`：`/api/agents/chat/stream` 与 approval POST 合并 `agentsAuthHeaders()`；未配置 agents token 时不带 header。
3. **App 登录/身份/退出**
   - 启动先 `fetchAuthMe()`：认证关闭 -> 直接进入本地模式（显示“本地模式”徽章）；认证启用且已有有效 token -> 进入并显示 `tenantId / userId / role`；401/无 token -> 显示中文 Token 登录界面，不提前发业务请求。
   - 登录界面：password 输入 Core API Token，提交经 `/auth/me` 校验后保存 sessionStorage 并进入；失败中文错误，不回显 token。
   - 右上角显示身份徽章 + 退出（清除 core token/principal、关闭运行流、回到登录界面）；监听未授权事件，401 时清空登录态并提示“登录已失效，请重新输入 Token”，避免循环。
   - 保留现有工单/审批/SSE/Trace 功能与样式；无新增前端依赖。
4. **Supervisor Token**
   - `SupervisorChat` 增加可选 `AGENTS_HTTP_TOKEN` 密码输入（sessionStorage 保存，与 core token 独立）；配置后 chat stream 与 approval POST 携带 Bearer；留空保持本地无 token；401 在面板显示错误。
5. **文档/验证**
   - README 认证章节补充 Web 登录/退出/401/两个 token 区别；运行 `web typecheck/build`、server/agents 全量回归、OpenSpec validate、OCR 审查、理解关与 HANDOFF。

## 限制

- 静态 API Token，无服务端登录/会话/过期/OAuth/OIDC/JWT；sessionStorage 关闭标签即丢失，需重新输入。
- 无多租户切换 UI；token 对应租户/角色由服务端配置决定。
- agents HTTP Token 与 core Token 是独立配置，界面分别输入；如需单点登录需后续引入认证服务/反向代理。
- 核心工单 SSE 改为 fetch 解析后不再有 EventSource 自动重连（原实现本就在 result/error 后主动关闭，保持不自动重复运行的安全语义）。
