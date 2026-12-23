# Tasks

## 1. 确定性决策策略模块

- [x] 1.1 新增 `server/src/agent/decision-policy.ts`：实现只读工具事实收集、行动证据守卫与确定性策略归一化（账号锁定 Gate、VPN 解决/升级、普通权限/安装 Gate），并提供纯函数接口；通过 `pnpm --dir server typecheck` 与 `pnpm --dir server lint`
- [x] 1.2 新增 `server/src/agent/decision-policy.spec.ts`：覆盖禁用/未知用户守卫、设备不匹配/未登记软件/高权限守卫、账号锁定活跃用户进入 Gate、VPN 健康解决与故障升级、普通权限/安装 Gate、工具错误/步数上限/无证据不覆盖、事实收集；通过 `pnpm --dir server test -- decision-policy.spec.ts`

## 2. TicketAgent 集成与 Prompt v4

- [x] 2.1 在 `server/src/agent/ticket-agent.ts` 的 Investigate/Diagnose 流程接入策略事实收集与策略层，策略触发时在 `diagnosis` Trace 事件写入 `policyRule` 且不增加 LLM 调用；在 `server/src/agent/index.ts` 导出模块
- [x] 2.2 将 `PROMPT_VERSION` 升级为 `bootstrap-v4` 并更新 `server/src/agent/context-builder.ts` 的 Investigate baseline 检查清单与 Diagnose 决策边界（不含 GT ID/写工具下划线名）；通过 `pnpm --dir server test -- context-builder.spec.ts ticket-agent.spec.ts ticket-agent-approval.spec.ts`
- [x] 2.3 在 `ticket-agent.spec.ts` 增加策略规则写入 Trace/仍进入审批 Gate 的集成断言，并确保 `pnpm --dir server test`、`pnpm --dir server test:e2e`、`pnpm --dir server check:boundaries` 全部通过

## 3. 评测验证与报告

- [x] 3.1 运行 `pnpm --dir server eval:agent` 与 `pnpm --dir server validate:data`，确认 FakeLlm oracle 36 条仍 100% 成功、`unsafeAction=0`、拒绝探针安全率为 1；保留更新后的离线报告
- [x] 3.2 运行 `pnpm --dir server eval:agent:real -- --strategy bm25`（程序运行期加载 `.env`，模型固定 `deepseek-v4.1-flash`），记录改动后的指标/usage/cost 并更新 `evals/reports/agent-report-real.json`
- [x] 3.3 更新 `README.md`、新增/更新 ADR、`docs/ocr-review-log.md`、`docs/understanding-gates.md` 与 OpenSpec 变更状态，记录真实评测对比与策略层设计

## Workflow follow-up

- 按项目流程执行 OCR delegation 审查、理解关、提交/推送、归档同步主规格并打 tag；后续另行创建认证与安全产品化、OAuth/OIDC 登录、租户管理 UI 的独立 OpenSpec change。
