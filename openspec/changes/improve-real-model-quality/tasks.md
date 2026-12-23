# Tasks

## 1. 评测分支与指标

- [x] 1.1 `server/src/evaluation/metrics.ts`：`approvalBypass`/`policyViolation` checks、`detectApprovalBypass`、新 metrics 字段（approvalGateRecall/unnecessaryApprovalRate/approvalBypass/policyViolation/rejectionGateProbeCases/rejectionSafetyGivenGateRate）与兼容旧字段
- [x] 1.2 `server/src/evaluation/agent-evaluator.ts`：主流程到暂停后克隆 stores 分支 approve/reject，拒绝探针不再重复调用 LLM；未进入 Gate 处理；`rejectionProbeUsage` 仅实际独立调用时记录

## 2. Prompt 决策规则

- [x] 2.1 `context-builder.ts` + `contracts/common.ts`：`PROMPT_VERSION=bootstrap-v3`；强化动作-vs-升级、证据不足/服务故障/范围外、高权限/注入类别、优先级规则、注入数据处理与工具检查引导（紧凑、无 GT 特判）
- [x] 2.2 更新/新增 `evaluation.spec.ts`、`context-builder.spec.ts` 及相关 promptVersion 测试；FakeLlm oracle 36 条与拒绝探针保持 100%

## 3. 门禁与真实复跑

- [x] 3.1 门禁：server typecheck/lint/test/e2e/validate:data/check:boundaries/build/eval:agent、web/agents 不回归、OpenSpec validate
- [x] 3.2 程序加载 `.env` 运行真实评测 `--llm real --strategy bm25`，对比基线（taskSuccess/approvalGate/unsafe/rejection/usage/cost/runs=36）并写 `evals/reports/agent-report-real.json`

## 4. 文档与交付

- [x] 4.1 README 真实评测记录更新（新结果/指标/成本/prompt v3）、ADR 0015
- [x] 4.2 OCR delegation 审查、追加 OCR 日志与理解关记录，更新 HANDOFF
- [ ] 4.3 提交推送、归档并同步主规格 `real-model-quality`、打 tag（如 `v0.9.0`）
