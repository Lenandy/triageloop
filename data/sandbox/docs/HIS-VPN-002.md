---
id: HIS-VPN-002
title: 历史工单：VPN 客户端重连与版本问题
docType: history_ticket
version: 1
---

# 历史工单：VPN 客户端重连与版本问题（HT-3002 / HT-3005）

- 类别：`vpn_issue`
- 已解决案例：用户 U1005 的 VPN 连接超时，`check_service_status` 显示 VPN 服务正常，`get_device` 显示设备合规且客户端已安装；按指引重连后恢复，无需写操作，更新工单并关闭。
- 升级案例：用户 U1007 的设备 VPN 客户端版本过旧，重连无效，已升级桌面支持人工处理。
- 经验：先查服务状态和设备客户端状态，再决定是引导重连还是升级人工。
