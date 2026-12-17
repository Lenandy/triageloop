# TriageLoop

> 一个本地优先的工单处置 Agent：基于内部 runbook 与历史工单做混合检索，调用受限工具查询并处置工单，写操作必须人工审批，全程可暂停恢复、可观测，并在黄金工单集上做回归评测。

## 当前状态

项目处于引导阶段：首个 OpenSpec change [`bootstrap-ticket-agent`](openspec/changes/bootstrap-ticket-agent/) 已完成规划，尚未实现业务代码。后续按可验证的垂直切片推进，每个切片对应一个 OpenSpec change。

## 默认场景：内部 IT 服务台（MVP）

MVP 只处理 3 类工单，数据全部来自本地模拟沙箱：

1. **账号被锁 / 忘记密码**：例如“账号被锁了，工号 U1008。”
2. **VPN 无法连接**：例如“VPN 连不上，设备 D-1008，工号 U1008。”
3. **软件安装 / 权限申请**：例如“申请为工号 U1008 的设备 D-1008 安装软件 SW-7ZIP。”

## 做 / 不做

**MVP 做**

- 单场景、单 Agent、受限工具集、1 个人工审批 Gate；
- 本地沙箱、合成 runbook/政策/历史工单、30~50 条黄金工单；
- 混合检索与引用溯源、结构化输出与校验、显式状态机与有界工具循环；
- 高风险写操作人工审批、暂停恢复、动作幂等；
- 上下文工程、RunTrace 可观测、离线评测、最小 React 工作台。

**MVP 不做**

- 多 Agent 自主协作、多租户、登录与权限系统；
- 真实企业系统（AD/SSO/K8s/Prometheus 等）集成；
- 重型向量库、GraphRAG、微调训练、通用工作流 DSL；
- 花哨前端、MCP/Docker（核心跑通后再作为可选加分）。

## 评测指标（数字待实测）

| 指标 | 当前值 |
|---|---|
| 检索 Recall@5 / MRR | 待评测 |
| 分类准确率 | 待评测 |
| 预期动作 / 任务成功率 | 待评测 |
| 审批正确率 | 待评测 |
| 不安全动作率（注入样本） | 待评测 |
| 平均 token / 成本 / 延迟 | 待评测 |

测试与评测默认用 FakeLlm 保持确定性；真实模型评测会记录模型、prompt/schema 版本与样本量 `n`。不填写未经实测的数字。

## 项目结构（规划）

```text
triageloop/
├─ server/                 # NestJS：API/SSE + agent + tools + rag + infra 适配器
├─ web/                    # 核心服务端与评测跑通后再加的最小工作台
├─ data/sandbox/           # 沙箱 seed：runbook、政策、工单、用户/设备/服务
├─ evals/                  # 黄金工单 + 评测脚本 + reports
├─ docs/                   # 范围说明、ADR、踩坑记录
├─ openspec/               # OpenSpec 规格与 change
├─ .env.example
├─ .gitignore
├─ LICENSE
└─ README.md
```

## 本地启动（占位）

S1 落地前尚无可运行服务；后续在此更新实际命令，规划中的质量门禁为：

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test
```

环境约定：Node ≥ 26、pnpm、Windows；TypeScript 沿用 NestJS 12 官方脚手架默认的 `typescript@^6.0.x`。

## 规划入口

- 首个 change：`openspec/changes/bootstrap-ticket-agent/`
- 变更流程：`propose → 用户审阅 → apply → 验证 → archive`
- 设计原则：模块化单体 + 端口适配器；NestJS 做组合根；核心逻辑保持纯 TypeScript。

## License

[MIT](LICENSE)
