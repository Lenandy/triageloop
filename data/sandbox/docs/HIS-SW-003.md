---
id: HIS-SW-003
title: 历史工单：设计软件安装审批与验证
docType: history_ticket
version: 1
---

# 历史工单：设计软件安装审批与验证（HT-3003）

- 类别：`software_access`
- 结果：已解决
- 摘要：用户 U1006 申请在设计部设备 D-1006 上安装设计软件。通过 `get_user`、`get_device` 确认设备归属和软件目录后，提出 `install_software` 并等待人工审批；批准后执行安装，再次查询设备确认软件已安装，最后更新工单并关闭。
- 经验：软件安装必须先审批后执行；验证失败或软件不在目录中应升级人工。
