# Proposal: bootstrap-ticket-agent

## Why

TriageLoop 目前只有项目约定，还没有可运行、可测试的 Agent 基线。先用一套完全确定性的本地沙箱和 FakeLlm 打通“收单 → 取证 → 诊断 → 审批 → 执行验证 → 收尾”的最小闭环，为后续接入真实检索、真实模型和评测提供稳定契约，避免一开始就依赖外部服务或一次性设计过度。

## What Changes

- 建立单仓库最小骨架（NestJS 组合根 + 纯 TypeScript 核心，目录遵循 HANDOFF）。
- 提供内部 IT 服务台沙箱数据：模拟用户/设备/服务/工单、10 份 runbook/政策/历史工单文档、30~50 条带标签黄金工单，以及可重复的 `reset` 脚本。
- 定义并实现 7 个 Agent 工具（4 个只读 + 3 个高风险写操作）和 2 个生命周期操作（`update_ticket`、`escalate`）的确定性 mock；所有工具统一走注册表与 Zod 参数校验。
- 实现显式状态机 `Triage → Investigate → Diagnose → AwaitApproval（按需）→ Act → Verify → Closed / Escalated`，用 FakeLlm 驱动一条工单走完闭环。
- 提供最小可用的知识检索端口与确定性实现，检索结果和诊断结论必须携带文档 ID + 片段引用；证据不足时升级人工。
- 高风险动作在 `AwaitApproval` 暂停，只有显式批准后才执行；执行后通过只读工具验证结果，失败则升级人工。
- 落盘最小 RunTrace（工单、状态迁移、检索引用、工具调用、审批、token/延迟占位、prompt/schema 版本）和最小单元/集成测试。

**本 change 不做**：真实 LLM 调用、BM25/向量混合检索与检索指标、结构化输出修复重试链、真实模型下的完整上下文预算、审批状态跨进程恢复与幂等加固、完整评测 harness、React 前端与 SSE、SQLite 性能优化、真实企业系统、MCP/Docker。

## Capabilities

### New Capabilities

- `ticket-intake`: 将原始工单结构化为类别、优先级、涉及用户/设备和缺失信息，并拒绝或升级范围外输入。
- `evidence-gathering`: 在受控步骤内检索带引用的内部文档，并且只通过只读工具补充用户、设备、历史工单与服务状态证据。
- `guarded-resolution`: 对高风险动作强制人工审批；批准后恢复执行、验证结果，并关闭或升级工单。

### Modified Capabilities

（无，项目暂无既有 spec。）

## Impact

- 新增 `server/` 核心与最小 NestJS 入口、`data/sandbox/` 沙箱种子、`evals/golden/` 黄金工单、`docs/` 约定记录。
- 核心模块新增 `agent`、`llm`、`tools`、`rag` 的端口与确定性实现，以及 `tickets`、`approvals`、`runs` 的最小应用服务与 JSON 持久化适配器。
- 新增 runtime 依赖仅限脚手架与 schema 校验所需；真实 AI SDK、SQLite、前端依赖和远程 GitHub 仓库均需用户另行确认。
- 不改动 `triageloop/` 之外的任何文件（根目录 `HANDOFF.md` 更新记录除外）。
