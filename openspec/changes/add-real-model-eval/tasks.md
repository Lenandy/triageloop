# Tasks

## 1. 评测核心与 usage

- [x] 1.1 `server/src/evaluation/metrics.ts`：`EvaluationObservation.usage`、`EvaluationCaseResult.rejectionProbeUsage?`、`EvaluationUsageSummary`、`aggregateEvaluationUsage`
- [x] 1.2 `server/src/evaluation/agent-evaluator.ts`：`evaluateGoldenCase`/`evaluateGoldenCases`/`runScenario` 注入 `llm?: LlmClient`；记录主运行/拒绝探针 usage；默认 FakeLlm 不变

## 2. CLI 真实模式

- [x] 2.1 `evals/evaluate-agent.ts`：`--llm`、`--strategy`、`--limit`、`--out`；real 模式加载根 `.env`、创建真实 LLM 客户端、单独报告 `agent-report-real.json`、`llm.mode=real-model`、model/prompt/schema/evaluatedCases/usage 汇总；fake 默认不变
- [x] 2.2 `server/package.json` 增加 `eval:agent:real`；确认 CI 仍只跑 fake `eval:agent`

## 3. 测试与真实运行

- [x] 3.1 更新/新增 `server/src/evaluation/evaluation.spec.ts`：usage 汇总、注入 LLM 被调用、fake 36 条保持通过
- [x] 3.2 门禁：server typecheck/lint/test/e2e/validate:data/check:boundaries/build/eval:agent、web/agents 不回归、OpenSpec validate
- [x] 3.3 运行期加载本地 `.env` 执行真实评测（bm25，36 条；助手不读取/输出 `.env` 与 key），写 `evals/reports/agent-report-real.json`，记录真实指标/usage/耗时

## 4. 文档与交付

- [x] 4.1 更新 README（真实评测命令、结果、模型/prompt/样本/usage/成本与局限）、`evals/golden/README.md`、ADR 0013
- [x] 4.2 OCR delegation 审查、追加 `docs/ocr-review-log.md` 与 `docs/understanding-gates.md`，更新 HANDOFF
- [ ] 4.3 提交推送、归档并同步主规格 `real-model-evaluation`、打 tag（如 `v0.7.0`）
