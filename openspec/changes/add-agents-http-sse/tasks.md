# Tasks

## 1. agents HTTP/SSE 基础设施

- [x] 1.1 `agents/src/http-config.ts`（环境配置与校验）、`sessions.ts`（MemorySession store/TTL/上限/同 session 串行锁）、`pending-approvals.ts`（审批注册表/超时/取消）
- [x] 1.2 `agents/src/http-server.ts`（Node http 路由、SSE 事件、token/tool/agent/handoff/approval/done/error、认证、body 限制、心跳、断开清理、审批 POST）
- [x] 1.3 `agents/src/http-cli.ts` + `agents/package.json` `serve` 脚本与测试脚本更新

## 2. Web UI

- [x] 2.1 `web/src/lib/agentsSse.ts`（fetch SSE 解析 + 审批 POST；无新依赖）
- [x] 2.2 `web/src/components/SupervisorChat.tsx`（打字机消息、tool/handoff 状态、审批卡片按钮、停止/新会话/错误）并挂载到 `App.tsx`
- [x] 2.3 `web/vite.config.ts` 增加 `/api/agents` 代理

## 3. 测试与验证

- [x] 3.1 `agents/test/http-sse.test.ts`：token/done、多轮 session、并发串行、认证/health、400/413、审批 approve/reject/404/超时、guardrail error、断开取消；fake API/ScriptedModel 不访问真实模型
- [x] 3.2 门禁：agents typecheck/test、web typecheck/build、server 不回归（typecheck/lint/test/e2e/validate:data/check:boundaries/build/eval:agent）、openspec validate
- [x] 3.3 真实 DeepSeek SSE 小规模冒烟（程序加载 `.env`，不读取/输出 key；`session,token×10,done`，token 22 字符）并关闭进程

## 4. 文档与交付

- [x] 4.1 README（启动/curl/Web 用法、事件契约、审批/认证/限制）、ADR 0014
- [x] 4.2 OCR delegation 审查、追加 `docs/ocr-review-log.md` 与 `docs/understanding-gates.md`，更新 HANDOFF
- [ ] 4.3 提交推送、归档并同步主规格 `agents-http-streaming`、打 tag（如 `v0.8.0`）
