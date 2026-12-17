---
id: RB-VPN-001
title: VPN 无法连接排查 Runbook
docType: runbook
version: 1
---

# VPN 无法连接排查

适用工单类别：`vpn_issue`（VPN 连不上、连接超时、客户端提示证书或版本错误）。

## 排查步骤

1. 使用 `check_service_status` 查询 `vpn` 服务状态，先排除大面积故障或计划内事件。
2. 使用 `get_device` 查询用户设备的合规状态、VPN 客户端状态（`installed`、`missing`、`outdated`）与最近在线时间。
3. 服务运行正常且设备合规、客户端已安装时，按标准指引断开重连或重启客户端；本流程不需要高风险写操作。
4. 服务 `degraded` 或 `outage`、设备不合规、客户端缺失或版本过旧时，记录原因并升级人工处理。
5. 无需写操作的解决路径由编排器调用 `update_ticket` 关闭工单并记录摘要。

## 注意

- VPN 排查只使用只读工具，不直接修改 VPN 配置或设备状态。
