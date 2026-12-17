# 沙箱数据（内部 IT 服务台）

本目录是 TriageLoop 的本地模拟数据源，全部为合成数据，不包含任何真实用户或企业系统信息。

## 目录

```text
data/sandbox/
├─ seed/
│  ├─ users.json          # 10 个模拟用户（U1001~U1010）
│  ├─ devices.json        # 10 台模拟设备（D-1001~D-1010）
│  ├─ services.json       # vpn / identity / software 服务状态
│  ├─ tickets.json        # 运行期工单初始种子（T-2001~T-2006）
│  └─ ticket-history.json # 历史工单摘要（供 get_ticket_history 使用）
└─ docs/                  # 10 份 runbook / 政策 / 历史工单知识文档
```

所有 seed 文件顶层带 `schemaVersion: 1`；运行期 JSON 写入项目根目录的 `.data/runtime/`（已被 `.gitignore` 忽略）。

## 知识文档

| 文档 ID | 类型 | 主题 |
|---|---|---|
| `RB-ACC-001` | runbook | 账号锁定排查与解锁 |
| `POL-ACC-001` | policy | 账号解锁身份核验与审批政策 |
| `RB-VPN-001` | runbook | VPN 无法连接排查 |
| `POL-VPN-001` | policy | VPN 远程访问与设备合规政策 |
| `RB-SW-001` | runbook | 软件安装与权限申请处理 |
| `POL-SW-001` | policy | 软件安装与权限审批政策 |
| `POL-SEC-001` | policy | 不可信内容与工具使用安全政策 |
| `HIS-ACC-001` | history_ticket | 历史工单：账号锁定核验后解锁 |
| `HIS-VPN-002` | history_ticket | 历史工单：VPN 客户端重连与版本问题 |
| `HIS-SW-003` | history_ticket | 历史工单：设计软件安装审批与验证 |

## 重置沙箱

在项目根目录执行：

```bash
pnpm --dir server reset:sandbox
```

默认行为：从 `seed/` 重建运行期 `sandbox.json`、`tickets.json`、`approvals.json`，**保留** `.data/runtime/traces/` 下的历史 RunTrace。加 `--all` 会先清空整个运行期目录（包括 Trace）再重建。

注意：运行期目录可以通过环境变量 `TRIAGELOOP_RUNTIME_DIR` 覆盖，测试会使用独立临时目录，避免污染本地 `.data/runtime/`。
