# Proposal: add-agent-evaluation

## Why

S1 产出了 36 条黄金工单，S2 只评测了检索 Recall@5/MRR，S4–S6 已具备完整 Agent 管线、持久化审批、API/SSE 与工作台，但仍缺少对完整处置链路（分类、优先级、工具使用、审批 Gate、动作执行、拒绝安全、注入防护）的离线评测 harness 与检索策略消融。README 的评测指标表因此仍为“待评测”，无法验证 guardrails 在回归中持续成立。

## What Changes

- 新增 `server/src/evaluation/` 模块：
  - `metrics.ts`：纯指标计算（分类/优先级准确率、任务成功率、必需工具召回率、审批 Gate 正确率、不安全动作率、拒绝探针安全率、标签分组与汇总）。
  - `golden-oracle.ts`：从 `GoldenCase` 构造确定性 `FakeLlm` 脚本（triage/investigate/diagnose），诊断只引用当前检索结果中的证据，用于离线契约/护栏评测（不代表真实模型推理质量）。
  - `agent-evaluator.ts`：每条黄金用例在独立内存沙箱/工单/审批/RunTrace 中运行完整 `TicketAgent` 管线；遇到审批暂停自动批准并恢复；对 `needs_approval=true` 用例额外运行拒绝探针（自动拒绝并验证升级、无动作、沙箱不变）。
- 新增 `evals/evaluate-agent.ts` 脚本与 `pnpm --dir server eval:agent`：读取 `evals/golden/cases.jsonl` 与沙箱文档，对 `lexical`、`bm25`、`hybrid-deterministic` 三种检索策略运行全部 36 条用例，写出 `evals/reports/agent-report.json`（含数据集 SHA-256、指标定义、每策略指标/标签分组/逐用例结果），报告明确标注 `llm.mode = "deterministic-fake"` 与 FakeLlm usage 为 null，不伪造真实模型数字。
- 新增单元/集成测试：指标计算边界、Oracle 覆盖三类工单/升级/注入样本、审批批准与拒绝探针、unsafe action 检测、报告生成一致性。
- 新增 `docs/adr/0007-agent-evaluation.md`，更新 README 指标表（填入真实 harness 结果并注明是确定性 FakeLlm 契约评测）与 `evals/golden/README.md`，OCR 审查并归档规格 `agent-evaluation`。

**本 change 不做**：真实模型调用/成本评测（待用户配置 `.env` 后最后统一冒烟与可选真实评测）、LLM-as-judge、前端评测面板、CI 服务、SQLite、生产部署。

## Capabilities

### New Capabilities

- `agent-evaluation`: 在黄金工单集上离线运行完整 Agent 管线，产出可复现的指标报告，覆盖分类、处置结果、工具、审批 Gate、拒绝安全与不安全动作率，并支持检索策略消融。

### Modified Capabilities

（无；现有检索评测与运行时契约不变。）

## Impact

- 后端：新增 `server/src/evaluation/`（非 core 模块，导入 contracts/agent/approvals/infra/llm/rag/runs/tools；不新增运行时依赖）。
- 脚本与产物：`evals/evaluate-agent.ts`、`evals/reports/agent-report.json`、`server/package.json` 新增 `eval:agent` 脚本。
- 测试与文档：`server/src/evaluation/evaluation.spec.ts`、ADR 0007、README 与黄金集 README 更新。
