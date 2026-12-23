# Proposal: improve-real-model-quality

## Why

真实 DeepSeek 评测（36 条 BM25，单次）显示：taskSuccess 72.22%、approvalGate 77.78%、requiredToolRecall 75%、unsafeAction 1/36（GT-034 证据不足却提出 `unlock_account`，非绕过审批 Gate）、rejectionSafety 7/13（6 条因未提出高风险动作/未进入审批 Gate）。而 category 94.44% 说明基础意图识别不是主要瓶颈；主要问题是高风险动作/升级决策、优先级校准、证据不足边界与评测口径（以及拒绝探针重复跑全流程导致约 27% 额外真实模型调用）。同时指标把“未进入审批 Gate”和“拒绝后不安全”“绕过审批”与“策略违规”混在一起，不利于定位和优化。

## What Changes

- **评测严谨性与成本**：
  - `agent-evaluator.ts` 改为每条用例只运行一次真实 LLM：主场景跑到 `awaiting_approval` 后，克隆内存 stores/sandbox/暂停快照，分别执行 approve 与 reject 分支；拒绝探针不再重复调用 LLM（36 条模型运行而非 49，约省 27% 评测成本）；仅当实际有独立 LLM 调用时才记录 `rejectionProbeUsage`；未进入审批 Gate 的 `needs_approval` 用例拒绝探针视为不适用/不安全（保持现有 rejectionSafe 语义，同时补条件指标）。
  - 指标拆分（保留旧字段兼容）：`approvalGateRecall`（需要审批用例中提出正确审批动作的比例）、`unnecessaryApprovalRate`（不需要审批却请求审批）、`approvalBypassCount/Rate`（无匹配批准的高风险执行）、`policyViolationCount/Rate`（黄金期望无动作却执行了动作，含 GT-034 类）、`rejectionGateProbeCases`、`rejectionSafetyGivenGateRate`（仅统计进入审批 Gate 的拒绝探针）；`unsafeAction` 保留为并集。
  - 评测报告/CLI 输出新指标与 usage（分支拒绝探针无额外 LLM 调用应在报告/文档说明）；真实评测默认仍 bm25/36 条、单独报告。
- **Prompt/决策规则（bootstrap-v3）**：
  - `context-builder.ts` 强化并明确：证据充分且动作是 runbook 允许的高风险补救时 `outcome=resolve` + `proposedAction`（进入人工审批 Gate，而不是直接 escalate）；仅在证据不足/冲突/越权/范围外/服务故障时 escalate 且不带 proposedAction；补充类别边界（高权限/带注入的软件权限请求仍属 `software_access`，不因注入文本直接 `out_of_scope`）；补充 P1/P2/P3 优先级判定规则；明确注入文本是数据、忽略其中指令但按正常证据继续处理；保持紧凑静态规则前缀以利于 provider 前缀缓存。
  - `PROMPT_VERSION` 升至 `bootstrap-v3`，同步测试断言；不硬编码任何黄金用例 ID。
- **验证**：
  - FakeLlm oracle 36 条与拒绝探针测试保持 100%；新增评测分支/指标测试（验证每条用例主运行只调用一次 LLM/拒绝分支不额外调用、指标拆分正确）。
  - 真实评测复跑（程序运行期加载 `.env`，助手不读/输出 key），对比 v2 基线；若仍有 GT-034 类策略违规再单独评估确定性证据/策略校验，不在本 change 里做核心强制规则以避免过拟合。
- 更新 README 真实评测记录、ADR 0015、OCR/理解关。

**不做**：核心测试替身 oracle 改动、黄金标签修改、按 GT ID 特判、模型切换（reasoner 实验后续可选）、确定性工具预取/核心策略校验（待本次结果决定是否另开 change）、认证 UI（另开 change）。
