# Proposal: add-real-model-eval

## Why

现有 `eval:agent` 使用确定性 `FakeLlm` + 黄金 oracle，只验证契约/指标/护栏回归，报告中的指标不是真实模型质量。为了能诚实评估真实 DeepSeek 模型在 36 条黄金工单上的表现，并记录真实模型、prompt/schema 版本、样本量、延迟与 provider usage/成本，需要增加“真实模型评测模式”，同时保持默认离线确定性评测不变。

## What Changes

- `server/src/evaluation/`：
  - `evaluateGoldenCase`/`evaluateGoldenCases` 支持注入 `llm?: LlmClient`（不传时保持原 `FakeLlm` oracle）；用于真实模型与测试替身。
  - `EvaluationObservation` 增加 `usage`（来自 RunTrace usage）；`EvaluationCaseResult` 增加可选 `rejectionProbeUsage`；新增 `aggregateEvaluationUsage(results)` 汇总主运行 + 拒绝探针的 provider/fake 来源、次数、input/output tokens、costUsd（缺失/未知时为 null）。
  - 指标与 tag 计算保持兼容。
- `evals/evaluate-agent.ts`：
  - CLI 增加 `--llm <deterministic-fake|real>`（默认 fake）、`--strategy <lexical|bm25|hybrid-deterministic|all>`、`--limit <n>`、`--out`；fake 默认输出 `agent-report.json`，real 默认输出 `agent-report-real.json`（不覆盖离线报告）。
  - real 模式运行期加载项目根 `.env`（不打印内容），使用 `createOpenAiCompatibleLlmClientFromEnv`（现有重试/超时/成本/缓存计价配置）；不创建 FakeLlm；报告 `llm.mode=real-model`、`model`、`promptVersion`、`schemaVersion`、`dataset.totalCases`/`evaluatedCases`、策略级真实 usage 汇总（main + rejection probes）；不写入任何 key。
  - real 模式默认策略 `bm25`（避免 3 倍调用）；fake 默认仍三策略；`--strategy` 可指定；`--limit` 为显式抽样并如实记录 `evaluatedCases`（默认 36 条全部）。
  - 报告 metricDefinitions 依模式说明 real/fake 语义；stdout 输出 usage 汇总。
- `server/package.json` 增加 `eval:agent:real`（等价 `--llm real`）；CI 仍只运行 fake `eval:agent`，不读取 `.env`、不调用真实模型。
- 新增测试：注入自定义 `LlmClient` 被真实调用；usage 聚合（provider/fake/mixed/缺失）；现有 evaluation 测试更新；CLI 真实模式缺配置时清晰失败（手动验证/单测）。
- 实际运行真实模型评测（`--strategy bm25`，36 条，必要时先小样本冒烟；由程序加载 `.env`，助手不读取/输出 `.env` 与 key），写入 `evals/reports/agent-report-real.json`，在 README 记录真实指标/样本量/模型/prompt 版本/usage/成本与限制。
- 更新 `evals/golden/README.md`、README、ADR 0013、OCR/理解关记录。

**本 change 不做**：在线评测服务/排行榜、自动调参、多次重复取均值/置信区间（可作为后续）、多模型横向对比 UI、改变黄金标签、把真实模型数字混入确定性 FakeLlm 报告、CI 调用真实模型。
