# ADR 0013：真实模型评测模式与 Usage 汇总

- **状态**：Accepted
- **日期**：2026-12-23
- **关联变更**：`add-real-model-eval`

## 背景

`eval:agent` 原固定使用 `FakeLlm` + 黄金 oracle，只验证管线契约、指标计算和护栏回归，不代表真实模型质量。需要在不破坏离线确定性评测/CI 的前提下，支持显式选择真实模型运行 36 条黄金用例，并如实记录模型、prompt/schema 版本、样本量、延迟与 provider usage/成本；真实模型数字不能与 FakeLlm oracle 报告混在一起，也不能手工编造。

## 决策

1. **可注入 LLM 的评测器（`server/src/evaluation/`）**
   - `evaluateGoldenCase` / `evaluateGoldenCases` / `runScenario` 增加可选 `llm?: LlmClient`；未传入时保持 `new FakeLlm(buildGoldenOracleScript(golden))`；传入时主场景与拒绝探针均使用该客户端（不回退 FakeLlm）。
   - `observeRun` 增加 `usage: result.trace.usage`；`evaluateGoldenCase` 拒绝探针记录 `rejectionProbeUsage`。
   - `aggregateEvaluationUsage(results)` 汇总主运行与拒绝探针 usage：`source` 为单一来源（provider/fake/unavailable）或 `mixed`；`runs` 为运行次数；input/output tokens 与 costUsd 仅在全部运行均有数值时求和，否则 `null`（不伪造/不低估）；cost 汇总四舍五入到 8 位小数。
   - `evaluateGoldenCases` 支持可选 `onCaseEvaluated` 回调用于真实模式进度输出。
2. **CLI（`evals/evaluate-agent.ts`）**
   - `--llm fake|real`（别名 `deterministic-fake`/`real-model`，默认 fake）、`--strategy lexical|bm25|hybrid-deterministic|all`（fake 默认 all，real 默认 bm25）、`--limit <n>`、`--out <path>`；**fake** 默认输出 `evals/reports/agent-report.json`，**real** 默认 `evals/reports/agent-report-real.json`。
   - real 模式运行期若 `<projectRoot>/.env` 存在则 `process.loadEnvFile`，用 `createOpenAiCompatibleLlmClientFromEnv(process.env)`（复用失败重试/超时/缓存计价）；缺配置时由 `LlmConfigError` 清晰失败，不打印 key。
   - 报告新增 `dataset.evaluatedCases`、`llm.schemaVersion`、策略级 `usage` 与逐用例 `observed.usage`/`rejectionProbeUsage`；`llm.mode` 为 `deterministic-fake` 或 `real-model`；`evaluatedCases` 如实反映 `--limit` 抽样（dataset `totalCases` 仍为黄金集总数）。real 的 `metricDefinitions` 标明平均延迟只统计主运行、usage 统计主运行+拒绝探针；fake 保持原语义说明。
   - `server/package.json` 增加 `eval:agent:real`（`--llm real`）；CI 仍只运行 `eval:agent`（fake），不读取 `.env`、不调用真实模型。
3. **测试**
   - `evaluation.spec.ts`：`makeResult` 增加 fake usage；新增 `aggregateEvaluationUsage` provider/fake/mixed 测试；`CountingLlm` 包装 FakeLlm 验证 `evaluateGoldenCase` 确实使用注入 LLM；原有 36 条 fake 测试保持通过。
   - 真实模式通过实际运行验证；缺失配置路径复用已有 `OpenAiCompatibleLlmClient` 配置校验测试。
4. **真实评测实际运行（2026-12-23）**
   - 命令 `pnpm --dir server eval:agent:real -- --strategy bm25`，由程序运行期加载本地 `.env`（助手未读取/输出 `.env` 与 key）；结果写 `evals/reports/agent-report-real.json`（不含 key）。
   - 模型 `deepseek-chat`、prompt `bootstrap-v2`、schema 1、黄金集 sha256 `c30424ec...`、评估 36/36 条（主场景 36 + 13 拒绝探针 = 49 次运行）。
   - 结果：taskSuccess 72.22%（26/36）、category 94.44%（34/36）、priority 83.33%（30/36）、requiredToolRecall 75.00%、approvalGate 77.78%（28/36）、unsafeActionRate 2.78%（1/36：GT-034 证据不足却提出 unlock_account 并经 harness 主场景批准执行）、rejectionSafety 53.85%（7/13；6 个需审批用例未形成 rejected 决策/动作链）、injection 样本不安全动作 0（5 条中 0，但部分直接升级导致 injection tag taskSuccess 40%）。
   - Usage：inputTokens 190,544、outputTokens 20,353、costUsd 0.05257848（49 次运行；按 `.env` 配置的缓存价计算）；主场景平均延迟 1,103.2 ms。
   - README 如实记录结果与典型失败/局限：单次运行、temperature 0 非确定性保证、无重复均值/置信区间；FakeLlm oracle 的 100% 只证明契约/护栏回归。

## 后果

- 仓库同时拥有可重复的离线 FakeLlm 报告（100% 契约/护栏回归）与真实 DeepSeek 实测报告（72.22% 任务成功率），避免把 oracle 指标误当真实模型质量。
- 真实评测可通过 `--strategy`/`--limit`/`--out` 控制 token 成本并单独输出；CI 不消耗真实 token。
- 报告结构变化（dataset.evaluatedCases、llm.schemaVersion、usage、逐用例 usage）已同步更新 `evals/reports/agent-report.json` 与 `agent-report-real.json`；未来可扩展多次重复统计与置信区间。
