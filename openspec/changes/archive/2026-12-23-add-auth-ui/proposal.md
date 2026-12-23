# Proposal: add-auth-ui

## Why

核心 API 已支持 `TRIAGELOOP_AUTH_TOKENS` Token 认证，agents HTTP SSE 已支持 `AGENTS_HTTP_TOKEN`，但 Web 工作台没有登录/Token 输入界面：`fetch` 与 `EventSource` 都不带 Authorization，启用认证后浏览器无法使用；Supervisor 面板也无法携带 agents token。需要补齐最小但完整的认证体验，让本地无认证模式保持兼容。

## What Changes

- 后端新增 `GET /auth/me`（受 `AuthGuard` 保护）返回 `{ authEnabled, principal: {tenantId,userId,role} }`；认证关闭时返回默认 local admin；启用且 token 无效时 401；导出 `getRequestPrincipal` 并补测试。
- Web 工作台（前端由子 agent 使用 `opencode-go/kimi-k3.2-flash#high` 实现）：
  - 启动先调用 `/auth/me`：认证关闭 → 直接进入本地模式（右上角显示“本地模式”）；认证启用且无/无效 token → 显示 Token 登录界面（输入 Core API Token，校验成功保存 `sessionStorage` 并进入工作台，错误显示且不泄露 token）；
  - 右上角显示当前身份（tenantId / userId / role）+ 退出登录；退出清除 core token 并回到登录界面（认证启用时）；
  - 所有核心 REST（tickets/approvals/runs 等）与核心工单 SSE（从 `EventSource` 改为 `fetch` + ReadableStream 解析 SSE，支持 Authorization header 与 AbortController/停止）携带 `Authorization: Bearer <coreToken>`；
  - 任意核心 API/SSE 返回 401 时触发重新登录（清空 principal 显示登录界面并提示）；
  - Agent Supervisor 面板增加可选 `AGENTS_HTTP_TOKEN` 输入（保存在 `sessionStorage`，与 core token 分开），`/api/agents/chat/stream` 与审批 POST 携带对应 Bearer；无 token 时保持现有本地行为；
  - 登录界面/按钮/身份徽章/错误提示中文化，样式与现有工作台一致，不新增第三方依赖。
- 更新 README 认证章节（Web 登录/Token 使用说明、两个 token 的区别、无认证兼容、退出/过期 401），ADR 0016；OCR/理解关/HANDOFF。

**不做**：OAuth/OIDC/JWT 登录页、用户注册/密码管理、后端登录接口（token 仍来自环境变量配置）、持久化 localStorage、多租户登录切换 UI、agents 认证协议变更、修改核心认证校验语义。
