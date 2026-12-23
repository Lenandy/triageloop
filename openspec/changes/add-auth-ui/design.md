# Design: add-auth-ui

## Context

核心认证由 `TRIAGELOOP_AUTH_TOKENS` + `AuthGuard` 实现；`/tickets*`、`/approvals*`、`/runs*` 需 Bearer。Web 工作台目前用 `fetch`（无 Authorization）与 `EventSource`（无法自定义 header），启用认证后无法使用；agents Supervisor 面板未知 `AGENTS_HTTP_TOKEN`。引入最小登录体验，保持无认证本地模式与现有测试完全兼容；前端 UI 由子 agent Kimi K3.2 Flash 实现，后端/集成/验收由主 agent 负责。

## Goals / Non-Goals

**Goals**：`GET /auth/me` 身份接口；Web Token 登录/退出/身份徽章/401 重新登录；核心 REST+SSE 带 Bearer（SSE 改 fetch 流）；Supervisor 面板可选 agents token；无认证模式无缝兼容；无新依赖；中文化 UI；文档/ADR/测试。

**Non-Goals**：服务端登录/会话/OAuth/OIDC/JWT/用户管理；localStorage 持久化（用 sessionStorage）；多租户切换；修改后端 token 校验语义；agents HTTP 协议变更；核心 SSE 改为 token 级。

## Decisions

1. **后端 `GET /auth/me`**
   - `auth.guard.ts` 导出 `getRequestPrincipal(req)`（req.auth ?? DEFAULT_LOCAL_PRINCIPAL）。
   - 新增 `server/src/api/auth.controller.ts`：`@Controller('auth') @UseGuards(AuthGuard)`；`@Optional() @Inject(AUTH_CONFIG) config?: AuthConfig`；`@Get('me')` 返回 `{ authEnabled: Boolean(config?.enabled), principal: getRequestPrincipal(req) }`；无 config/禁用时 AuthGuard 设置默认 principal 返回 `authEnabled=false`；启用且无/错 token 由 Guard 401。
   - 注册到 `api/index.ts` 与 `app.module.ts` controllers；现有自定义 TestingModule 未包含 AuthController 不受影响；auth-multi-tenant.spec 增加 AuthController 测试。
2. **Web 认证状态与 API header（`web/src/lib/auth.ts`, `api.ts`, `sse.ts`）**
   - `auth.ts`：sessionStorage key `triageloop.core.token` / `triageloop.agents.token`；`readCoreToken/saveCoreToken/clearCoreToken/readAgentsToken/saveAgentsToken/clearAgentsToken`（try/catch，SSR 安全），`coreAuthHeaders()`/`agentsAuthHeaders()` 返回 `{ Authorization: 'Bearer ...' }` 或 `{}`，`notifyUnauthorized()` 派发 `window` 自定义事件或回调（仅当启用认证时由 App 处理）。
   - `api.ts`：`readErrorMessage` 导出；所有 `requestJson` 请求合并 `coreAuthHeaders()`；`fetchAuthMe()` 调 `/auth/me`（带 core token）；401 时触发未授权通知（由 App 监听）并抛出 `ApiError(401,...)`；`fetchHealth` 保持公开。
   - `sse.ts`：移除 EventSource，改用 `fetch('/tickets/:id/stream', {headers:{Accept:'text/event-stream',...coreAuthHeaders()}, signal})` + body reader + TextDecoder 解析 SSE（事件 run_started/trace/result/run_error，注释/心跳忽略，CRLF 归一，多行 data）；401/非 2xx 调用 `readErrorMessage` 并回调 `onStreamError`（401 同时触发未授权事件）；`result`/`run_error` 后主动结束 reader；返回的 close() abort controller 并抑制后续回调；网络/解析错误回调 `onStreamError`，不自动重连。保持 `subscribeTicketRun` 导出签名兼容 App。
   - `agentsSse.ts`：`streamSupervisorChat`/`decideSupervisorApproval` 合并 `agentsAuthHeaders()`；401 错误由面板显示。
3. **App 认证门与 UI（前端子 agent 实现，主 agent 审阅）**
   - App 启动先 `fetchAuthMe()`（带已存 core token）：
     - 200 且 `authEnabled=false`：`principal = local admin`，进入工作台，右上角显示“本地模式”；
     - 200 且 `authEnabled=true`：设置 principal，进入工作台；
     - 401：清空 principal/可保留 token 供重试？清空无效 core token，显示登录界面（认证启用）；错误提示。
   - 登录界面：居中卡片、密码输入 Core API Token、提交按钮、错误信息、说明文字（token 来自 `TRIAGELOOP_AUTH_TOKENS`）；提交调用 `fetchAuthMe` 校验，成功 `saveCoreToken` 并设置 principal；失败显示中文错误（不显示 token）。
   - 右上角身份徽章：tenant/user/role + 退出按钮；退出清除 core token（可选保留 agents token？退出核心登录清除 core token 并回到登录界面；agents token 保留/由面板管理）；监听未授权事件（401）清空 principal 并显示“登录已失效，请重新输入 Token”。
   - 未认证/登录中不初始化工单/健康检查/SSE，避免无意义 401 请求与闪烁；核心 hooks 保持 React 调用顺序（条件放在 effect 与 render 分支）。
   - Supervisor 面板：header 增加可选 password 输入 `AGENTS_HTTP_TOKEN`（sessionStorage 保存，与 core token 分开），说明本地未启用可留空；现有会话/审批/流式/新会话/停止/错误逻辑保持；token 改变后新请求生效。
   - 样式 Tailwind v4 与现有卡片/按钮一致；无新依赖。
4. **测试/验收**
   - 后端：auth-multi-tenant.spec 增加 AuthController 到 createApp controllers；测试 auth disabled `/auth/me` -> 200 authEnabled false local principal；auth enabled 无/错 token 401；acme token -> 200 authEnabled true principal acme/alice/agent；viewer 可访问 `/auth/me`（GET 只读）。
   - 前端：`pnpm --dir web typecheck`/`build`；人工审查代码/无 token 泄露/401 处理；PowerShell/curl 可启动 auth-enabled server? 可选做一次真实接口验证（无需浏览器）。
   - 全量 server 回归、agents 回归、openspec validate；OCR 审查（包含 web TS/TSX）。
5. **文档**：README 认证章节增加 Web 登录/退出/401/两个 token 说明；ADR 0016；OCR/理解关/HANDOFF。

## Risks / Trade-offs

- `sse.ts` 从 EventSource 改 fetch 解析需保持原有行为（事件回调、result/run_error 关闭、断开清理）；前端无单测运行器，靠类型检查/构建与代码审查；实现需严谨处理 CRLF/分块/abort/401。
- sessionStorage 仅当前 tab 有效、关闭标签即丢失；不写 localStorage 降低 token 持久化风险；静态 token 无过期/刷新，仍属基础认证体验。
- 登录界面在认证关闭时不显示；避免给本地演示增加门槛；启用认证后所有 API/SSE 必须带 header，避免混合 401。
- 前端由子 agent 生成，主 agent 必须复审代码、运行 typecheck/build、检查中文文案/token 处理/OAuth/EventSource 残留；与后端接口契约保持 `/auth/me`。

## Migration Plan

无数据迁移；令牌继续通过环境变量配置，用户在 Web 输入即可持久到本 tab；回退删除 auth UI 改动即可恢复无认证直接使用（后端 `/auth/me` 可保留）。

## Open Questions

无。
