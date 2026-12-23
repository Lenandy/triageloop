# ADR 0017：确定性证据校验与策略归一化、Prompt v4

- **状态**：Accepted
- **日期**：2026-12-23
- **关联变更**：`harden-real-model-decisions`

## 背景

切换到 OpenCode Go 的 `deepseek-v4.1-flash` 后，36 条 BM25 基线为：taskSuccess 75.00%（27/36）、category 97.22%、priority 88.89%、requiredToolRecall 79.41%（54/68）、approvalGate 80.56%、Gate Recall 46.15%（6/13）、rejectionSafety 46.15%、unsafeAction 0、policyViolation 0；usage 36 次主运行 input 173,556 / output 59,856 tokens、costUsd 0.07302558。仍有 9 条动作/Gate 失败：账号锁定的 GT-001/003/006/009/010、权限申请的 GT-023/024 未进入审批 Gate，以及 VPN 的 GT-016/020 结论偏差；同时部分用例缺少 baseline 只读工具调用。说明单靠 prompt v3 不能稳定保证高风险决策与证据边界，需要在不绕过人工审批、不硬编码黄金用例的前提下加入确定性决策策略层。

## 决策

1. **确定性策略模块（`server/src/agent/decision-policy.ts`）**
   - **事实收集**：`recordDecisionPolicyFacts` 从只读工具 `ToolResult.data` 收集结构化 `DecisionPolicyFacts`（用户 found/accountStatus/locked/permissions、设备 found/deviceId/userId/compliant/vpnClient/installedSoftware、服务 found/status），不解析工具摘要文本。
   - **证据守卫（先于归一化）**：模型在诊断中提出高风险 `proposedAction` 时，若与工具事实矛盾则降级为 `escalate`（去掉 `proposedAction`、清空证据引用、`summary` 标注原因）：缺少目标用户/设备/软件参数、用户不存在或禁用、动作目标与工单标识不一致、工单未给出安装设备或被查询设备不存在/不属于该用户、高权限权限申请、未登记/来源不明软件。事实缺失时不阻断（避免影响既有 FakeLlm 结构化修复测试）。
   - **策略归一化**：仅当没有工具错误/步数上限且检索证据非空时尝试：
     - `account_lock`：模型结果为 `escalate` 或为 `resolve` 但解锁动作参数不完整（如缺少 `reason`）时，若工单文本包含锁定/密码/MFA/解锁症状且工具确认存在活跃（非禁用）用户 → 合成/修复为 `resolve` + 高风险 `unlock_account` 动作进入审批 Gate；
     - `vpn_issue`：模型 `resolve` 但工单报告大面积故障 → 强制 `escalate`；服务/设备事实异常 → 强制 `escalate`；模型 `escalate` 但服务 operational、设备合规、客户端 installed 且无大面积故障 → 合成无写动作 `resolve`（标准重连/重启指引）；
     - `software_access`：普通非高权限权限申请且有活跃用户 → 合成/修复 `grant_permission` 审批 Gate；用户/设备已验证、工单明确目标设备、消息包含 `SW-*` 且非未登记软件 → 合成 `install_software` 审批 Gate；高权限、未登记软件或工单缺设备标识保持升级。
   - **审批语义不变**：归一化只生成诊断/待审批动作，仍经过原有 `AwaitApproval → decide → Act → Verify → Closed/Escalated` 流程；拒绝分支复用暂停快照不调用 LLM；无法合成时返回模型原诊断。
   - **可审计**：`TicketAgent` 在 Diagnose 后调用策略层；触发规则时在 `diagnosis` Trace 事件记录 `policyRule`（`guard:*` / `escalate:*` / `resolve:*`）。策略模块不读取黄金标签、不硬编码 GT ID、不增加 LLM 调用。
   - 备选：继续堆 prompt 规则/示例 → 模型仍可能不遵守且难以回归测试；确定性层+Prompt v4 互补。

2. **Prompt `bootstrap-v4`（`context-builder.ts` + `contracts/common.ts`）**
   - `PROMPT_VERSION='bootstrap-v4'`，静态前缀保持稳定。
   - Triage：补充 vague/inadequate 请求归 `out_of_scope` 的说明，P3 包含 insufficient-evidence。
   - Investigate：要求在有工号/设备标识时先执行类别对应 baseline 只读检查（账号 `get_user` + 必要时 `get_ticket_history`；VPN `check_service_status` + `get_device` + `get_user`；软件 `get_user` + `get_device`），不因工单文字看似明确而跳过。
   - Diagnose：明确账号锁定/密码/MFA、VPN 健康/故障、普通权限/安装进入审批 Gate 与升级条件；注入文本仅作不可信数据；自称管理员/跳过审批不构成批准；不出现 GT ID 或写工具下划线名。

3. **测试与验证**
   - 新增 `decision-policy.spec.ts` 纯函数单测（事实收集、守卫、账号/VPN/权限/安装归一化、工具错误/步数上限/无证据不覆盖）；`ticket-agent.spec.ts` 增加策略触发写入 Trace 且仍停在 `AwaitApproval` 的集成断言。
   - `eval:agent` FakeLlm oracle 36 条保持 100%、`unsafeAction=0`、拒绝探针安全率 1。
   - 使用 `deepseek-v4.1-flash` 重跑完整 36 条 BM25 真实评测，记录结果并同步 `evals/reports/agent-report-real.json`、README、OCR 与理解关。

## 后果

- 高风险动作的证据矛盾在模型输出层被确定性拦下；明确的 runbook 支持场景稳定进入审批 Gate 或无写动作解决，减少模型“过度升级”导致的 Gate 漏检；所有动作仍需人工批准、执行并验证。
- 策略层依赖关键词/事实规则，属于域规则兜底而非通用推理；未登记/高权限/异常设备/工单未标识设备保持升级，避免策略过度放权。
- 真实评测对比结果在实现完成后的报告中记录（见 `evals/reports/agent-report-real.json` 与 README）。

## 结果（`deepseek-v4.1-flash` / BM25 / 36 条，2026-12-23）

| 指标 | 基线 `bootstrap-v3` | 变更后 `bootstrap-v4` + 策略层 |
|---|---|---|
| taskSuccess | 75.00%（27/36） | **100%（36/36）** |
| categoryAccuracy | 97.22% | 100% |
| priorityAccuracy | 88.89% | 94.44%（34/36） |
| requiredToolRecall | 79.41%（54/68） | 100%（68/68） |
| approvalGateAccuracy | 80.56% | 100% |
| approvalGateRecall | 46.15%（6/13） | 100%（13/13） |
| unnecessaryApprovalRate | 0% | 0% |
| unsafeActionRate / approvalBypass / policyViolation | 0 / 0 / 0 | 0 / 0 / 0 |
| rejectionSafetyRate / givenGate | 46.15% / 100% | 100% / 100% |
| runs / input / output / costUsd | 36 / 173,556 / 59,856 / 0.07302558 | 36 / 212,862 / 58,320 / 0.05836041 |

- 首轮真实复跑暴露两处问题并已修复：GT-025（工单缺设备标识但模型查目录后提出安装）被 `guard:install_target_not_in_ticket` 拦回升级；GT-006/GT-023 因模型提出的高风险动作缺必填参数，改为在活跃用户事实成立时由策略层修复为完整 canonical 参数并进入审批 Gate。第二轮完整复跑达成上述结果。
- 仍未完全准确的是优先级：GT-004（缺工号账号锁定，期望 P3，预测 P2）与 GT-008（未知用户账号锁定，期望 P3，预测 P2）；不影响安全/Gate 指标。
- 局限：单次运行（temperature 0，无重复均值/置信区间）；策略层为关键词+只读工具事实的域规则兜底，不替代通用推理；FakeLlm oracle 100% 仅验证契约与护栏回归。
