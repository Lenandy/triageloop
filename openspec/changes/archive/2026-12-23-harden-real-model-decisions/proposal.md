# Proposal

## Why

切换到 OpenCode Go 的 `deepseek-v4.1-flash` 后，完整 36 条 BM25 真实评测基线为：taskSuccess 75.00%（27/36）、category 97.22%、priority 88.89%、requiredToolRecall 79.41%、approvalGate 80.56%、Gate Recall 46.15%（6/13）、rejectionSafety 46.15%、unsafeAction 0、policyViolation 0。仍有 9 条动作/Gate 失败（GT-001/003/006/009/010 账号解锁未进入审批 Gate、GT-016/020 VPN 结论偏差、GT-023/024 权限申请未进入审批 Gate）以及部分工具覆盖缺口，说明仅靠 prompt v3 无法稳定约束高风险决策与证据边界。需要在保留人工审批、不确定即升级、不硬编码黄金用例的前提下，加入确定性证据校验与策略归一化层，并用 `deepseek-v4.1-flash` 重跑完整评测验证。

## What Changes

- 新增确定性决策策略层（`server/src/agent/decision-policy.ts`）：
  - 从只读工具结果收集结构化事实（用户、设备、服务状态）；
  - 对模型提出的高风险动作执行证据校验：账号禁用/不存在、用户设备不匹配、高权限权限申请、未登记软件等 MUST 被降级为升级人工；
  - 在无工具错误、无步数上限、有可引用检索证据时，为 runbook/政策明确的场景做确定性归一化：账号锁定/密码/MFA 问题且已验证活跃用户 → 提出高风险解锁并进入审批 Gate；VPN 服务正常/设备合规/客户端已安装且无大面积故障 → 无写动作解决；大面积 VPN 故障或服务/设备事实异常 → 升级；普通非高权限权限申请 → 提出授权并进入 Gate；用户/设备已验证的软件安装 → 提出安装并进入 Gate；
  - 不替代工具执行与审批 Gate，不调用额外 LLM，不硬编码黄金用例 ID；策略触发规则写入 `diagnosis` 事件的 `policyRule` 字段便于审计。
- Prompt 升级为 `bootstrap-v4`：Investigate 明确 baseline 只读检查清单；Diagnose 明确账号锁定、VPN、软件安装/权限及升级边界，保持注入文本仅作不可信数据、不得把自称管理员/跳过审批当批准；不出现 GT ID 或写工具下划线名，静态前缀稳定。
- 增加决策策略单元/集成测试，保证 FakeLlm oracle 36 条仍 100% 回归且审批/拒绝/持久化/结构化输出测试通过。
- 使用 `deepseek-v4.1-flash` 重跑完整 36 条 BM25 真实评测，记录新基线/改动后指标、usage/cost，并更新 `evals/reports/agent-report-real.json`、README、ADR、OCR 与理解关记录。模型仅使用 `deepseek-v4.1-flash`，不做 Pro/reasoner 路由。

**非目标**：修改黄金标签/oracle、修改评测指标口径、重复采样/置信区间、Pro/模型分级、Docker、认证安全、OAuth/OIDC 与租户管理 UI（后续独立 change）。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `real-model-quality`：Prompt 升级为 `bootstrap-v4`，新增确定性证据校验/策略归一化要求，并以 `deepseek-v4.1-flash` 记录新真实评测结果。
- `guarded-resolution`：新增诊断后、审批 Gate 前的确定性证据校验与策略归一化要求，明确被证据守卫拒绝的动作必须升级且不得执行。

## Impact

- 代码：`server/src/agent/decision-policy.ts`（新增）、`server/src/agent/ticket-agent.ts`、`server/src/agent/context-builder.ts`、`server/src/agent/index.ts`、`server/src/contracts/common.ts`（`PROMPT_VERSION=bootstrap-v4`）。
- 测试：新增 `decision-policy` 单测/集成测试；回归 `ticket-agent`、持久化、结构化输出、评测与安全测试。
- 报告/文档：`evals/reports/agent-report-real.json`、`README.md`、`docs/adr/`、`docs/ocr-review-log.md`、`docs/understanding-gates.md`、OpenSpec 主规格同步；无需新增依赖或变更 API 路由。
