# Tasks

## 1. 后端身份接口

- [x] 1.1 `auth.guard.ts` 导出 `getRequestPrincipal`；新增 `api/auth.controller.ts`（`GET /auth/me`）并注册到 `api/index.ts`、`app.module.ts`
- [x] 1.2 `auth-multi-tenant.spec.ts` 增加 AuthController：无认证模式 local principal、启用无/错 token 401、有效 token 返回 tenant/user/role

## 2. Web 认证体验（前端子 agent Kimi K3.2 Flash）

- [x] 2.1 `web/src/lib/auth.ts` + `api.ts` + `sse.ts`：sessionStorage token、coreAuthHeaders/agentsAuthHeaders、`fetchAuthMe`、401 通知、核心 SSE 改 fetch 流并带 header/abort
- [x] 2.2 `App.tsx` + 登录组件：启动 `/auth/me` 检查、Token 登录界面、错误提示、身份徽章/退出、401 重新登录、无认证本地模式兼容、未认证不加载业务
- [x] 2.3 `SupervisorChat.tsx` + `agentsSse.ts`：可选 agents token 输入/保存/携带 Bearer（chat + approval）
- [x] 2.4 主 agent 复审前端改动、修复问题、`pnpm --dir web typecheck`/`build`

## 3. 验证与文档

- [x] 3.1 门禁：server typecheck/lint/test/e2e/validate:data/check:boundaries/build/eval:agent、agents typecheck/test、web typecheck/build、openspec validate
- [x] 3.2 README 认证章节更新（Web 登录/退出/401/两个 token）、ADR 0016
- [x] 3.3 OCR 审查、追加 OCR 日志/理解关/HANDOFF
- [ ] 3.4 提交推送、归档同步主规格 `auth-ui`、tag `v0.10.0`
