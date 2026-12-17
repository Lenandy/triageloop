---
id: HIS-ACC-001
title: 历史工单：账号锁定核验后解锁
docType: history_ticket
version: 1
---

# 历史工单：账号锁定核验后解锁（HT-3001）

- 类别：`account_lock`
- 结果：已解决
- 摘要：用户 U1008 因连续输错密码导致账号锁定。通过 `get_user` 确认账号为 `active` 且 `locked=true`，按 `POL-ACC-001` 核验身份后提交 `unlock_account` 审批；审批通过后执行并再次查询确认已解锁，最终关闭工单。
- 经验：身份核验与审批记录必须保留；拒绝或无法核验时升级人工。
