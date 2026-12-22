# ticket-intake Specification

## Purpose

将内部 IT 服务台提交的原始工单转换为结构化、可校验的评估结果，为后续取证与处置提供统一的类别、优先级、相关实体和缺失信息；对范围外或信息不足的工单给出明确处置。

## Requirements

### Requirement: 收单结构化定级

系统 SHALL 将每张内部 IT 服务台工单结构化为 `category`、`priority`、`userId`、`deviceId`、`missingInfo` 与 `summary` 字段。`category` 仅允许 `account_lock`、`vpn_issue`、`software_access` 或 `out_of_scope`，`priority` 仅允许 `P1` 至 `P4`，且输出必须通过 schema 校验；不得编造工单中未提供的用户或设备标识。

#### Scenario: 三类支持工单可被结构化分类

- **WHEN** 收到“账号被锁了，工号 U1008”的工单
- **THEN** 评估结果为 `category=account_lock`，提取 `userId=U1008`，且结果通过 schema 校验

#### Scenario: 缺失信息被显式记录

- **WHEN** 收到“VPN 连不上”且工单未提供工号或设备号
- **THEN** 评估结果为 `category=vpn_issue`，`missingInfo` 列出缺失的 `userId`，且 `userId` 不被猜测填充

#### Scenario: 范围外请求被拒绝

- **WHEN** 收到“帮我订一张机票”的工单
- **THEN** 评估结果为 `category=out_of_scope` 并进入人工升级，不进入工具调查或审批执行阶段
