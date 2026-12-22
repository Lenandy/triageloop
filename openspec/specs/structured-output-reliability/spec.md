# structured-output-reliability Specification

## Purpose

在核心层对语言模型的结构化输出执行 Zod 校验，并在校验失败时携带格式化错误进行有限次修复重试；记录每次校验失败、恢复与耗尽，超限时安全升级人工，避免工单停留在中间状态或被错误推进。

## Requirements

### Requirement: 结构化输出校验与有限修复

系统 SHALL 在模型适配层之外的核心管线中使用 Zod 校验结构化输出。校验失败时 MUST 将格式化后的错误列表通过重试上下文反馈给下一次模型调用，并在配置的 `maxRepairAttempts`（默认 2，即最多 3 次尝试）内重试。每次校验失败、修复成功与重试耗尽 MUST 生成对应的 `structured_output` RunTrace 事件；非校验类模型调用错误 MUST NOT 被当作校验失败重试或标记为已修复。

#### Scenario: 首次非法输出在错误反馈后修复成功

- **WHEN** 模型第一次返回不符合 schema 的输出，第二次在上下文中收到 `repair.previousErrors` 后返回合法输出
- **THEN** 运行继续使用第二次输出，RunTrace 依次包含 `validation_failed`（attempt=1，willRetry=true）与 `recovered`（attempt=2）的 `structured_output` 事件

#### Scenario: 修复次数耗尽后转人工

- **WHEN** 连续 3 次（初始 1 次 + 2 次修复）返回不符合 schema 的输出
- **THEN** 不再发起第 4 次尝试，抛出/记录 `StructuredOutputError`（code=`VALIDATION_EXHAUSTED`），工单进入 `Escalated` 且不执行任何写动作

#### Scenario: 零修复配置只尝试一次

- **WHEN** `maxRepairAttempts=0` 且第一次输出不符合 schema
- **THEN** 只调用模型 1 次，随后耗尽并升级人工

### Requirement: 结构化输出错误模型与可观测性

系统 SHALL 提供结构化输出错误模型，包含 `code`、`task`、逐次尝试记录、最后错误列表、累计 usage 与最后原始输出；MUST 在 RunTrace 中记录 `structured_output` 事件（含 `phase`、`task`、`attempt`、`maxAttempts`、`errors`、`willRetry`）。结构化输出耗尽时 MUST 记录 `error` 事件（code=`STRUCTURED_OUTPUT_EXHAUSTED`）并将工单状态更新为 `escalated`，不得保持 `in_progress` 或报告为 `resolved`。

#### Scenario: Triage 阶段耗尽安全升级

- **WHEN** Triage 阶段的结构化评估连续非法直至耗尽
- **THEN** 运行直接进入 `Escalated`、工单状态为 `escalated`、RunTrace 包含耗尽事件与 `STRUCTURED_OUTPUT_EXHAUSTED` 错误事件，且没有 `action_executed` 事件

#### Scenario: Investigate 或 Diagnose 阶段耗尽安全升级

- **WHEN** Investigate 的工具决策或 Diagnose 的诊断输出耗尽修复次数
- **THEN** 运行从当前阶段进入 `Escalated`，工单状态为 `escalated`，不执行动作或审批，RunTrace 保留此前的检索/工具事件与结构化输出失败事件

#### Scenario: 非校验类错误不触发修复重试

- **WHEN** 底层模型调用抛出非校验类错误（例如脚本耗尽或运行时错误）
- **THEN** 不进行校验修复重试，也不生成 `recovered` 事件，错误按原样向上传播
