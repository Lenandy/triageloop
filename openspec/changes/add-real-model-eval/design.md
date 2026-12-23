# Design: add-real-model-eval

## Context

`evals/evaluate-agent.ts` 目前固定 FakeLlm oracle，`evaluateGoldenCase` 内部 `runScenario` 直接 `new FakeLlm(buildGoldenOracleScript(golden))`，无法注入真实 `LlmClient`；报告只含 FakeLlm 指标，无 token/成本。用户已配置本地 DeepSeek `.env`（程序运行期读取，助手不读取内容），并同意最后执行真实模型评测（token 量小）。已有 `OpenAiCompatibleLlmClient` 支持 DeepSeek Chat Completions、结构化修复、重试/超时、缓存计价，可直接复用。

## Goals / Non-Goals

**Goals**：评测执行支持注入 LLM；真实模式复用现有适配器与 `.env`；报告区分 fake/real、记录真实模型/prompt/schema/样本量/usage/cost；真实报告单独输出不覆盖离线报告；默认 fake/CI 行为不变；测试覆盖注入与 usage 聚合；实际运行真实评测并如实记录。

**Non-Goals**：改动黄金标签或 oracle；在线评测服务/多次重复统计/置信区间；多模型对比 UI；CI 调用真实模型；把真实数字写入 fake 报告。

## Decisions

1. **可注入 LLM（`server/src/evaluation/agent-evaluator.ts`）**
   - `EvaluateGoldenCaseOptions`、`runScenario`、`evaluateGoldenCases` 增加 `llm?: LlmClient`；`runScenario` 使用 `params.llm ?? new FakeLlm(buildGoldenOracleScript(golden))`。
   - `observeRun` 写入 `usage: result.trace.usage`；`evaluateGoldenCase` 在拒绝探针后写入 `rejectionProbeUsage: probe.result.trace.usage`（无探针时不设置）。
2. **Usage 汇总（`metrics.ts`）**
   - `EvaluationObservation` 增加 `usage: TraceUsage`；`EvaluationCaseResult` 增加可选 `rejectionProbeUsage?: TraceUsage`。
   - `EvaluationUsageSummary { source: 'provider'|'fake'|'unavailable'|'mixed'; runs: number; inputTokens: number|null; outputTokens: number|null; costUsd: number|null }`；`aggregateEvaluationUsage(results)` 收集主运行 + 拒绝探针 usage，source 取并集（单一或 mixed），字段仅在全部有数值时求和否则 null（诚实处理缺失/未计价）。
   - 现有 metrics/tag 字段不变，避免破坏离线报告/测试；fake 结果 usage 全 null，仍明确 source=fake。
3. **CLI（`evals/evaluate-agent.ts`）**
   - 选项：`--llm fake|deterministic-fake|real|real-model`（默认 fake）、`--strategy lexical|bm25|hybrid-deterministic|all`（fake 默认 all，real 默认 bm25）、`--limit <positive int>`、`--out <path>`（fake 默认 `evals/reports/agent-report.json`，real 默认 `evals/reports/agent-report-real.json`）。
   - real 模式：`loadEnvFileIfPresent(join(projectRoot, '.env'))`（来自 app-runtime，运行期加载）；`const llm = createOpenAiCompatibleLlmClientFromEnv(process.env)`；传给 evaluateGoldenCases；报告 `llm = {mode:'real-model', model: llm.model, promptVersion: PROMPT_VERSION, schemaVersion: SCHEMA_VERSION}`；不打印 key。fake 报告 `mode:'deterministic-fake', model: FAKE_LLM_MODEL_ID`。
   - 评估样本：`selectedCases = limit ? goldenCases.slice(0, limit) : goldenCases`；报告 `dataset.totalCases = goldenCases.length`、`evaluatedCases = selectedCases.length`，`metricDefinitions` 增加说明；stdout 打印 dataset/sample/llm 及每策略 usage。
   - 策略构建：只对请求策略构造/运行（`buildStrategies` 后过滤）；`--limit` 仅选前 N 条并如实记录（默认全 36），避免误导。
   - `server/package.json` 增加 `eval:agent:real` 脚本（`--llm real`），CI 仍运行 `eval:agent`（fake）。
4. **测试**
   - `evaluation.spec.ts`：`makeResult` 增加 fake usage；新增 `aggregateEvaluationUsage` provider/fake/mixed 测试；注入 `CountingLlm`（包装 FakeLlm 脚本或手工返回）验证 `evaluateGoldenCase` 使用注入客户端；现有 36 条 fake 测试保持通过。
   - CLI real 缺配置测试：可手动运行 `--llm real` 在临时 env 下确认 `LlmConfigError`（不读 `.env`）；或在 `evaluate-agent.ts` 导出 parse/load? 保持脚本简单，用单元测试覆盖核心 + 手动验证 CLI；CI 不运行 real。
5. **真实运行**
   - 实现后先运行小样本 `--llm real --strategy bm25 --limit 3 --out evals/reports/.tmp-real-smoke.json`（可选、删除临时文件）确认兼容与耗时；再运行完整 36 条 `--llm real --strategy bm25` 写 `evals/reports/agent-report-real.json`。全程程序加载 `.env`，助手不读取/打印 `.env` 或 key；报告不含 key。
   - README 记录真实指标、模型、prompt/schema、样本量、usage/cost、实际耗时与局限（单次运行、温度 0 但非确定性保证、拒绝探针为主场景的额外重复运行、DeepSeek 兼容端点）。

## Risks / Trade-offs

- 真实 36 条 × (1 主运行 + 13 拒绝探针) × 约 3 次 LLM 调用，耗时可能数分钟、产生一定 token 成本；用户已同意小规模运行。可通过 `--limit`/`--strategy` 控制；默认 36 条如实记录 `evaluatedCases`。
- DeepSeek 结构化输出/修复可能偶发失败；评测如实记录失败/升级，不做人工修饰；传输重试/超时可减轻瞬时错误。
- 注入 `llm` 后同一客户端跨 case 复用，适配器无会话状态，成本/usage 按 RunTrace 汇总；拒绝探针是额外运行，与主场景分开计入 usage。
- 报告 usage 只要任一运行缺失 token/成本就返回 null（避免低估）；真实 DeepSeek 配置了价格时 `costUsd` 应非空，若未配价格则如实为 null。

## Migration Plan

无破坏性变更；默认 fake 行为不变。真实模式需本地 `.env`（DeepSeek 配置与可选价格/重试/超时）；报告写入单独文件。回滚移除 real 模式与报告即可。

## Open Questions

无。
