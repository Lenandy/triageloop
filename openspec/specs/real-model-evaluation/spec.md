# real-model-evaluation Specification

## Purpose

为 Agent 评测增加可显式选择的真实模型运行模式与真实 usage/成本汇总，使用现有 OpenAI 兼容适配器与黄金集，在不影响默认离线 FakeLlm 评测和 CI 的前提下产出真实模型报告。

## Requirements

### Requirement: 可注入 LLM 的评测执行

`evaluateGoldenCase` 与 `evaluateGoldenCases` SHALL 接受可选 `llm: LlmClient`；未提供时 MUST 保持原确定性 `FakeLlm` 黄金 oracle 行为。提供时主场景与拒绝探针 MUST 使用该注入客户端（不得回退 FakeLlm）。评测结果 SHALL 记录每次运行来自 `RunTrace.usage` 的 usage：主场景写入 `observed.usage`，拒绝探针写入可选 `rejectionProbeUsage`。

#### Scenario: 注入客户端被使用

- **WHEN** 测试传入记录调用次数的 `LlmClient` 替身运行 `evaluateGoldenCase`
- **THEN** 该替身的 generate 被调用，结果来自其输出；未传 llm 时仍使用 FakeLlm 并通过全部 36 条

#### Scenario: usage 汇总

- **WHEN** 调用 `aggregateEvaluationUsage` 汇总主运行与拒绝探针结果
- **THEN** provider 来源且 token 齐全时返回总和与 runs 次数；fake/缺失值返回 source=fake/mixed 且对应字段为 null

### Requirement: 真实模型评测 CLI 选项与安全

`evals/evaluate-agent.ts` SHALL 支持 `--llm <deterministic-fake|real>`（默认 fake）、`--strategy <lexical|bm25|hybrid-deterministic|all>`、`--limit <n>`、`--out <file>`。real 模式 SHALL 运行期加载项目根 `.env` 并用 `createOpenAiCompatibleLlmClientFromEnv` 创建真实客户端，不读取/打印 key 内容；默认策略 `bm25`、默认输出 `evals/reports/agent-report-real.json`。fake 默认三策略、输出原 `agent-report.json`。

#### Scenario: 缺配置时真实模式清晰失败

- **WHEN** `.env` 未配置 `LLM_BASE_URL`/`LLM_MODEL` 且运行 `--llm real`
- **THEN** 失败并给出 `LlmConfigError` 提示，不发起真实请求、不打印任何 key

#### Scenario: fake 模式与 CI 不受影响

- **WHEN** 运行默认 `pnpm --dir server eval:agent`
- **THEN** 仍为确定性 FakeLlm、三策略、不读取 `.env`/不访问网络；CI 不调用真实模型

### Requirement: 真实模型报告内容

真实报告 MUST 标注 `llm.mode=real-model`、模型、prompt/schema 版本、`dataset.totalCases`、`evaluatedCases`、指标、逐用例结果及策略 usage 汇总（input/output tokens、costUsd 或 null）。`--limit` 抽样 MUST 如实记录 `evaluatedCases`；报告 MUST NOT 包含 key；fake 报告保持 `llm.mode=deterministic-fake` 语义。

#### Scenario: 真实模式报告如实记录

- **WHEN** 运行 `--llm real --strategy bm25`（默认全部 36 条或显式 `--limit`）
- **THEN** 写出 `agent-report-real.json`，`llm.mode=real-model`、`evaluatedCases` 等于实际评估数、usage 汇总来自真实 RunTrace，不使用未实测数字

#### Scenario: 抽样如实标注

- **WHEN** 使用 `--limit 1` 运行真实模式
- **THEN** `dataset.totalCases=36`、`evaluatedCases=1`，报告不声称已评估全部用例
