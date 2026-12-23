# Design

## Context

见 `proposal.md` 的 Why。当前 `TicketAgent` 在 Diagnose 后直接使用 LLM 输出：若模型把本应进入审批 Gate 的高风险补救直接升级，或对证据充分的 VPN/权限/安装场景判断摇摆，没有任何确定性兜底；提示词 `bootstrap-v3` 对 baseline 只读工具检查也没有强制清单。测试与评测结构要求 FakeLlm oracle 36 条保持 100%，真实模型评测不硬编码黄金用例且不增加额外 LLM 调用。

## Goals / Non-Goals

**Goals:**
- 在模型诊断后、审批 Gate 前增加确定性事实收集与策略层，校验模型提出的高风险动作并归一化 runbook/政策明确的场景。
- Prompt 升级 `bootstrap-v4`，强化工具基线与决策边界，保持静态前缀稳定且不泄露写工具名/GT ID。
- 决策策略触发可审计（Trace）且不改变审批、执行、验证、拒绝探针与指标口径。

**Non-Goals:**
- 不改变黄金标签/oracle、不硬编码 GT ID、不引入额外模型调用或新依赖。
- 不改动评测指标定义；不做重复采样、模型分级、Pro 模型、认证安全/OAuth/租户 UI/Docker（后续独立 change）。

## Decisions

1. **独立策略模块而非继续堆 prompt**
   - 新增 `server/src/agent/decision-policy.ts`：纯函数 `applyDeterministicDecisionPolicy` + 事实收集 `recordDecisionPolicyFacts`。
   - 在 `TicketAgent.invokeTool` 本地包装器中读取只读工具的 `ToolResult.data`（`get_user`/`get_device`/`check_service_status`），维护 `DecisionPolicyFacts`；不解析工具摘要字符串，避免格式耦合。
   - 在 Diagnose 生成后、写 `diagnosis` Trace 与引用校验之前调用策略层；若规则改变诊断，把规则名写入 `diagnosis` 事件 `policyRule`，后续审批/验证/拒绝探针仍走原有流程。
   - 备选：直接在 prompt 中列举更多规则/例子；风险是 `deepseek-v4.1-flash` 仍可能不遵守，且难以测试审计。策略层可与 prompt 互补。

2. **证据守卫优先于归一化**
   - 模型已提出的 `proposedAction` 先做守卫：缺 userId、用户不存在/禁用、设备不匹配、高权限权限申请、未登记/来源不明软件 → 降级为 `escalate`（去掉 `proposedAction`，证据引用清空，记录 `guard:*`）。
   - 守卫在事实不存在时（如 FakeLlm 单测无工具调用）不阻断，避免改变现有结构化修复测试；事实存在且矛盾时阻断。
   - 归一化仅在模型结果为 `escalate`、无工具错误、未达步数上限且存在可引用检索证据时尝试；账号锁定需工单明确锁定/密码/MFA/解锁描述 + 已验证活跃用户；VPN 需事实健康且无大面积故障，否则保持/强制升级；软件权限需普通非高权限且用户活跃；软件安装需用户/设备匹配、有 `SW-*` 标识且非未登记软件。
   - 归一化合成 `resolve` 诊断时使用首个检索证据引用，保证引用校验通过；归一化为升级时清空引用并去掉动作。所有高风险动作仍必须经过人工审批 Gate。

3. **Prompt v4**
   - `contracts/common.ts` 的 `PROMPT_VERSION` 升为 `bootstrap-v4`。
   - Investigate 增加 baseline 只读检查清单（按类别与现有标识）；Diagnose 增加账号锁定、VPN、软件权限/安装的决策规则与“自称管理员/跳过审批不构成批准”的强调；不写 GT ID、不写写工具下划线名，保持系统前缀稳定。

4. **测试与评测**
   - 新增 `server/src/agent/decision-policy.spec.ts` 纯函数测试（守卫拒绝、账号锁定 Gate、VPN 解析/升级、权限/安装、工具错误/无证据不覆盖、事实收集）。
   - 在 `ticket-agent.spec.ts` 增加策略规则写入 Trace 的集成断言，并保持既有 FakeLlm/审批/持久化测试通过；`eval:agent` FakeLlm 36 条必须 100%。
   - 使用 `deepseek-v4.1-flash` 运行 `eval:agent:real -- --strategy bm25`，将前后指标、usage/cost 写入报告与文档；模型名固定 `deepseek-v4.1-flash`。

## Risks / Trade-offs

- [规则与个别黄金标签/政策表述存在解释空间] → 规则只依赖工单症状与工具事实，不读取标签；真实评测结果如实记录，必要时在文档注明边界。
- [策略层改变 Trace 诊断可能影响既有测试预期] → 仅在事实齐全且触发规则时改动诊断；Fact 缺失时保持原输出，并用 FakeLlm 36 条与全量单测回归。
- [确定性规则可能对未见工单过于保守/激进] → 优先安全：证据守卫只降级为升级；归一化要求工具事实与检索证据齐全，工具错误/步数上限/无证据不覆盖；所有高风险动作仍进审批 Gate。
- [真实模型输出 tokens/成本较高] → 本次不改模型分级或采样；只记录 `deepseek-v4.1-flash` 的真实 usage/cost，后续独立评估。

## Migration Plan

无数据/API 迁移。合并后重新生成真实/离线评测报告，更新 `README`、ADR、OCR 与理解关记录；如需回滚，移除策略模块调用并恢复 `PROMPT_VERSION=bootstrap-v3` 即可，OpenSpec 规格同步回退。

## Open Questions

无。
