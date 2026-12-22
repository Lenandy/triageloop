# token-budgeting Specification

## Purpose

在上下文中同时支持字符与 token 预算，使用确定性 token 估算按优先级裁剪低价值内容，确保系统策略和输出 schema 永不裁剪，并让预算结果可测试、可记录。

## Requirements

### Requirement: Token 预算与优先级裁剪

系统 SHALL 提供确定性的 `estimateTokenCount` 估算并支持 `maxTokens` 预算；默认 `TicketAgent` 使用 `maxTokens=3000` 与既有 12,000 字符上限。超预算时 MUST 继续按既定顺序裁剪（已排除假设 → 旧假设 → 低分片段/旧工具摘要 → 工单 → 高分片段/最新摘要 → 未决问题 → 已确认事实），系统策略与输出 schema MUST NOT 被裁剪；预算结果 MUST 暴露 `maxTokens`、`estimatedTokens`、`usedChars`、`droppedSections`。

#### Scenario: 超 token 预算按优先级裁剪

- **WHEN** 上下文估算 token 数超过 `maxTokens` 且字符数未超上限
- **THEN** 按既定优先级丢弃数据段直到估算 token 不超过上限，同时 `prompt.system` 保持不变且包含输出 schema

#### Scenario: 默认 agent 使用 token 预算

- **WHEN** `TicketAgent` 未显式配置 `contextMaxTokens` 运行工单
- **THEN** 每次拼装的上下文预算上限为 3000 token，且 RunTrace/上下文构建过程不编造 token usage
