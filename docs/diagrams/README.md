# TriageLoop 学习图谱（Archify 图集）

这组图用于**系统性地看懂全貌**，再**局部地定位到具体模块与文件**，解决仓库文件分散、不知道先看哪里的问题。

> 证据基线：所有图都由 Archify 生成，源码引用固定到已提交的 `4eed7add874cfe1517e7ea5e1d563e0e9009bfa5`（`v0.14.0`）。当前工作区中尚未提交的改动不包含在这些图里。
>
> 后续变化：多页面控制台与只读观测 API 见 ADR 0021；NestJS 应用层模块整理（`server/src/modules/`、`server/src/composition/`、`TenantRuntimeResolver`、`ApiExceptionFilter`）见 ADR 0022，因此图 04 的目录快照早于这些文件，最新模块布局以 ADR 0022 为准。

## 推荐阅读顺序

### 第一遍：先看全貌

| 顺序 | 图 | 回答什么问题 | 重点文件 |
|---|---|---|---|
| 1 | [01 系统总览](./01-system-overview.architecture.html) | 项目由哪些运行时组件构成？Web、API、Runtime、Agent、工具、存储、模型接入、只读 MCP 与外部 Supervisor 怎么连起来？ | `server/src/app-runtime.ts`、`server/src/api/`、`server/src/runtime/`、`server/src/mcp/`、`agents/src/`、`web/src/` |
| 2 | [04 仓库模块地图](./04-repo-module-map.tree.html) | 每个目录和 `server/src` 模块分别负责什么？文件怎么归类？先读哪些？ | `server/src/*` 各模块、`web/`、`agents/`、`evals/`、`data/`、`docs/`、`openspec/` |

### 第二遍：理解怎么运作

| 顺序 | 图 | 回答什么问题 | 重点文件 |
|---|---|---|---|
| 3 | [02 工单处置生命周期](./02-ticket-lifecycle.lifecycle.html) | TicketAgent 的状态机怎么走？哪些分支进入人工审批？拒绝、动作失败、验证失败分别去哪？ | `server/src/agent/ticket-agent.ts`、`server/src/approvals/approval-service.ts` |
| 4 | [05 证据与决策数据流](./05-evidence-decision-dataflow.dataflow.html) | 工单、沙箱、runbook、检索证据、LLM 诊断、决策策略、引用校验、审批、工具和 Trace 之间是什么数据关系？ | `server/src/agent/decision-policy.ts`、`citation-validator.ts`、`context-builder.ts`、`server/src/tools/tool-registry.ts` |
| 5 | [03 一次运行与审批恢复时序](./03-run-and-approval-sequence.sequence.html) | 从 `GET /tickets/:id/stream` 到审批暂停，再到批准、恢复、验证、关闭，一次完整调用的协作顺序是什么？ | `server/src/api/tickets.controller.ts`、`approvals.controller.ts`、`runs.controller.ts`、`runtime/ticket-runtime-service.ts` |

> 建议顺序：**01 → 04 → 02 → 05 → 03**。  
> 先把“目录和组件”装进脑子，再看状态机和数据流，最后用时序图把 HTTP / SSE / 审批恢复串成一条线。

## 一张纸的组织方式

```text
TriageLoop
├─ server/                 主后端与自研 Agent 核心
│  └─ src/
│     ├─ contracts/        数据结构与 Zod schema（最底层，不依赖任何人）
│     ├─ agent/            TicketAgent 状态机、上下文、决策策略、引用校验
│     ├─ tools/            ToolRegistry 与 9 个内置工具
│     ├─ rag/              BM25、向量、混合检索
│     ├─ llm/              LlmClient 端口、FakeLlm、结构化输出修复
│     ├─ runtime/          运行期门面、RunEventBus、租户运行期注册表
│     ├─ approvals/        审批服务与存储端口
│     ├─ runs/             Trace 与暂停快照存储端口
│     ├─ tickets/          工单存储端口
│     ├─ infra/            JSON / SQLite 适配器、seed、文档加载、重置
│     ├─ concurrency/      KeyedLock 细粒度并发锁
│     ├─ evaluation/       黄金 oracle、完整管线评测器、指标
│     └─ api/              控制器、Guard、DTO、SSE、错误映射
│        security/         限流、CORS、安全头、审计
│        auth/             静态 Token、角色、OIDC
│        tenants/          平台管理员与租户管理
│        mcp/              只读 MCP 白名单
│        cli/              run / reset / mcp 命令行入口
├─ web/                    React 工作台（工单、审批、证据、Trace、聊天、租户管理）
├─ agents/                 OpenAI Agents SDK Supervisor 对话层
├─ evals/                  36 条黄金用例、评测脚本、离线/真实模型报告
├─ data/sandbox/           本地模拟 seed 与 10 份 runbook/政策/历史工单文档
├─ docs/                   ADR 0001–0020、OCR 审查、理解关、本图集
└─ openspec/               24 个主规格与 20 个已归档变更
```

依赖方向（被 `pnpm --dir server check:boundaries` 强制检查）：

```text
contracts ← 核心能力模块 ← infra 适配器 ← api / cli 入口
```

### 两个容易混淆的边界

- **本地沙箱 ≠ 临时内存**：它是可持久化的模拟业务环境（用户/设备/服务/历史工单），JSON 与 SQLite 都能持久化其状态，`SandboxStore` 只是领域端口；接入真实 AD/ITSM/CMDB/软件中心时替换的是数据源适配器，而不是“持久化”本身。
- **MCP 是独立只读 stdio 进程**：`pnpm --dir server mcp` 暴露 7 个只读查询（4 个只读 Agent 工具 + `list_tickets`/`get_ticket`/`get_run`），不经过 HTTP API，不暴露写操作或审批/恢复；`agents/` Supervisor 是独立对话层，通过 REST 创建/启动工单、通过 MCP 做只读研究，高风险动作仍回到核心审批 Gate。

## 局部阅读路线（配合图 04）

1. **数据形状**：`server/src/contracts/` —— 先知道工单、审批、诊断、ToolResult、RunTrace、暂停快照长什么样；
2. **受限工具**：`server/src/tools/agent-tool.ts` → `builtin/` → `tool-registry.ts`；
3. **Agent 主流程**：`server/src/agent/ticket-agent.ts` 的 `runTicketInternal` 与 `resumeFromSnapshot`；
4. **证据与护栏**：`context-builder.ts` → `decision-policy.ts` → `citation-validator.ts`；
5. **RAG 与模型**：`rag/` → `llm/` → `infra/openai-compatible-llm-client.ts`；
6. **运行期与 API**：`runtime/ticket-runtime-service.ts` → `api/tickets.controller.ts` → `api/sse.ts`；
7. **前端与扩展**：`web/src/App.tsx` → `agents/` → `mcp/` → `auth/` / `security/` / `tenants/`；
8. **评测与流程**：`eval*` → `evaluation/` → `openspec/` 与 `docs/adr/`。

## 如何使用这些图

- 直接用浏览器打开任意 `.html` 文件；它们是 Archify 生成的自包含交互页面，不依赖外部网络；
- 页面里可以切深浅主题、聚焦节点、展开 Focus/卡片、导出图片等；
- 图中带源码证据的可点击引用固定在上面标注的提交，适合对照 `git show <commit>:<path>` 阅读；
- 同目录下的 `*.delivery.json`、`*.finalize*.json`、`*.browser-check.json` 是 Archify 的验证与溯源回执，不是正文内容。

## 自测：看完图后应该能回答

1. 一张工单从进入系统到 `Closed` 或 `Escalated`，中间经过哪些状态、哪些人工 Gate？
2. 为什么模型不能绕过审批直接执行 `unlock_account`？代码在哪几层拦住了它？
3. 暂停快照里保存了什么？为什么进程重启后还能继续执行？幂等键如何防止重复副作用？
4. `docId#chunkId` 引用校验和确定性决策策略分别在什么时机生效？
5. `ToolRegistry` 的阶段白名单、参数校验、审批匹配分别防止什么问题？
6. JSON/SQLite 存储、KeyedLock、RunEventBus 在运行期各承担什么职责？
7. 从 Web 发出 `GET /tickets/:id/stream` 到收到 `result`，经过哪些组件、返回哪些 SSE 事件？
8. 仓库的依赖方向是什么？新增模块时应该放在哪一层？
