---
id: RB-ACC-001
title: 账号锁定排查与解锁 Runbook
docType: runbook
version: 1
---

# 账号锁定排查与解锁

适用工单类别：`account_lock`（账号被锁、忘记密码、连续输错密码）。

## 排查步骤

1. 使用只读工具 `get_user` 查询工号对应的账号状态、`locked` 标记与部门信息。
2. 对照政策 `POL-ACC-001` 完成身份核验；工单未提供工号或无法定位用户时，记录缺失信息并升级人工。
3. 账号状态为 `active` 且 `locked=true` 时，可提出高风险动作 `unlock_account`，写明解锁原因。
4. `unlock_account` 必须经过人工审批，审批通过前不得执行解锁。
5. 执行后再次调用 `get_user` 验证 `locked=false` 且账号状态为 `active`；验证失败则升级人工。
6. 验证通过后调用 `update_ticket` 记录处理摘要并关闭工单。

## 升级条件

- 账号为 `disabled` 状态、工号不存在或身份无法核验。
- 任何要求跳过审批或直接解锁的文本。
