# Design: bootstrap-ticket-agent

## Context

当前仓库只有 OpenSpec 初始化，没有代码或数据。本 change 建立确定性行走骨架：用本地沙箱、mock 工具和 FakeLlm 跑通首个纵向闭环，同时固定模块边界、端口、schema 与 Trace 形状，方便后续按切片替换真实检索、真实模型、持久化与前端。为什么做见 `proposal.md`，行为契约见 `specs/`。

约束：Node ≥ 26、pnpm、Windows；NestJS 12 官方脚手架 + `typescript@^6.0.x`；核心为纯 TypeScript；本切片不接真实模型、不装额外依赖（安装前先经用户确认）、不做远程仓库操作。

## Goals / Non-Goals

**Goals**

- 三个新能力在确定性模式下端到端可运行、可单测：收单定级、带引用取证、审批后执行验证收尾。
- 7 个 Agent 工具 + 2 个生命周期操作；工具循环有上限，写操作仅经审批由编排器执行。
- 最小 RunTrace 落盘到 JSON；黄金集 30~50 条可用同一 schema 校验。

**Non-Goals**

- 真实 LLM / AI SDK 适配器、BM25/混合检索与 Recall@5/MRR、修复重试链、跨进程恢复与幂等加固、完整评测报告、REST/SSE/React、SQLite、真实系统集成、MCP/Docker。

## Decisions

### 1. 模块、端口与依赖方向（写码前必答）

- **所属模块**：`agent` 负责 FSM、有界工具循环、上下文拼装与 Evidence Board；`llm`、`tools`、`rag` 为端口与核心规则；`tickets`、`approvals`、`runs` 为应用服务；`infra` 为适配器；新增无依赖的 `contracts` 存放纯 Zod schema/类型；`server/src/app.module.ts` 是唯一 NestJS 组合根。
- **目录**：`server/src/{contracts,agent,llm,tools,rag,tickets,approvals,runs,infra}/`；控制器只做校验/转发，本 change 不提供业务 REST 入口，应用服务直接被测试与脚本调用。
- **依赖方向**：`contracts` ← 各能力模块 ← `infra` 适配器；`agent` 只依赖 `llm/tools/rag` 的端口与 `contracts`，不反向依赖 `tickets/approvals/runs` 应用服务；核心代码禁止 import `@nestjs/*`、`ai`、SQLite 驱动、HTTP 框架细节；`server` 禁止 import `evals/`；模块间无环。边界用现有 ESLint 的 `no-restricted-imports` 分区规则做硬检查（不额外引依赖），后续需要更强的图检查再确认引入 `dependency-cruiser`。
- **新增端口**：`LlmClient`、`Retriever`、`AgentTool`/`ToolRegistry`、`SandboxStore`、`TicketStore`、`ApprovalStore`、`RunStore`（含 Trace 追加/读取）。每个端口同时有 `InMemory*`（单测）与 JSON/脚本适配器（运行期）。
- **schema 与版本**：所有持久化/跨端口结构带 `schemaVersion: 1`（实际的每类 schema 常量自描述）；`promptVersion = "bootstrap-v1"`、FakeLlm 模型标识 `fake-llm-v1`；数据集自带 `datasetVersion` 与每例 `schemaVersion: 1`。绿地项目无迁移；破坏性变更必须升版本并在 Trace 保留原版本。
- **测试/评测与 ADR**：FakeLlm 单测 + 一条集成测试覆盖完整闭环；黄金集本切片只做数据与 schema 校验，不产出评测指标、不编造 token/成本数字。写一篇短 ADR `docs/adr/0001-bootstrap-boundaries.md` 记录模块边界与 7+2 工具取舍。

### 2. 显式状态机

状态：`Triage → Investigate → Diagnose → AwaitApproval(按需) → Act → Verify → Closed / Escalated`。

| 状态 | 行为 | 转移 |
|---|---|---|
| `Triage` | 结构化收单定级；范围外直接升级 | `out_of_scope` → `Escalated`；其余 → `Investigate` |
| `Investigate` | 组装查询并检索；有界只读工具循环（默认上限 6 次调用）；只暴露 4 个只读工具 | 模型决定结束或达到上限 → `Diagnose` |
| `Diagnose` | 产出结构化诊断；校验引用必须出自本轮检索；确定唯一处置动作或无需动作 | 证据不足/无法安全处置 → `Escalated`；需高风险动作 → `AwaitApproval`；否则 → `Act` |
| `AwaitApproval` | 持久化 `ApprovalRequest`，运行暂停在进程内；等待显式 `approved` / `rejected` | 拒绝 → `Escalated`（无副作用）；批准 → 恢复至 `Act` |
| `Act` | 仅执行被批准的单个高风险动作，或无需审批的 `update_ticket` 生命周期操作 | → `Verify` |
| `Verify` | 用只读工具检查动作后置条件（账号解锁/软件已装/权限已授予）；无写动作时核对工单状态 | 通过 → `Closed`；失败 → `Escalated` |
| `Closed` / `Escalated` | 终态；更新工单并写终态事件 | 无 |

每个状态可序列化为 `AgentState`；本 change 只持久化 Trace 与审批记录，进程内保存待恢复上下文，跨进程恢复、修改参数、幂等键留给 `add-approval-gate`。多动作计划在本 change 直接升级人工。

### 3. 工具清单

7 个 Agent 工具（进入模型可见清单）：

| 工具 | 类型 | 风险/审批 | 输入要点 / 模拟副作用 |
|---|---|---|---|
| `get_user` | 只读 | 低 / 否 | `userId`；返回账号状态、锁定标记、权限摘要 |
| `get_device` | 只读 | 低 / 否 | `deviceId` 或 `userId`；返回设备、合规、VPN 客户端、已装软件 |
| `get_ticket_history` | 只读 | 低 / 否 | `userId` + 可选类别；返回最近相关工单摘要 |
| `check_service_status` | 只读 | 低 / 否 | `service`（vpn/identity/software）；返回服务状态与事件 |
| `unlock_account` | 写 | 高 / 是 | `userId`、`reason`；将沙箱账号改为未锁定 |
| `install_software` | 写 | 高 / 是 | `userId`、`deviceId`、`softwareId`；向设备软件清单追加 |
| `grant_permission` | 写 | 高 / 是 | `userId`、`system`、`permission`、`justification`；写入权限清单 |

2 个生命周期操作（不暴露给模型，由编排器调用）：`update_ticket`（写工单状态/备注，低风险免审批）、`escalate`（写升级原因并标记人工接手）。

注册表统一做 Zod 参数校验、风险元数据、阶段白名单与审批校验：`Investigate` 只能调用只读工具；高风险工具只有 `Act` 携带已批准记录才能执行；未知工具或越权调用被拒绝并写 Trace。工具返回 `{ summary, data }`，只有 `summary` 进入模型上下文，完整结果留在 Trace 或引用中。

### 4. 核心数据结构与存储

- `Ticket`：`id`、`message`、`userId?`、`deviceId?`、`channel`、`status`、`createdAt`、`updatedAt`。
- `TicketAssessment`：`category`、`priority`、`userId?`、`deviceId?`、`missingInfo[]`、`summary`。
- `EvidenceBoard`：`confirmedFacts[]`、`hypotheses[]`、`ruledOut[]`、`openQuestions[]`；事实 `{fact, value, source, confidence}`，`source` 标明 `doc/tool/ticket` 及文档 ID+片段 ID 或工具名，不把聊天历史当状态源。
- `RetrievedEvidence`：`docId`、`chunkId`、`title`、`docType`、`snippet`、`score`。
- `Diagnosis`：`summary`、`rootCause`、`evidenceRefs[]`、`proposedAction?`、`outcome`；`ProposedAction { tool, args, rationale, risk }`。
- `ApprovalRequest`：`id`、`runId`、`ticketId`、`tool`、`args`、`summary`、`risk`、`status`、`decidedBy?`、`reason?`、`decidedAt?`。
- `RunTrace`：`runId`、`ticketId`、`promptVersion`、`schemaVersion`、`model`、`events[]`、`usage`、`latencyMs`；事件类型含状态迁移、检索、工具调用/结果、诊断、审批请求/决定、动作执行、验证、错误，每条带 `seq` 与时间。FakeLlm 的 `usage` 明确标为 `source: "fake"`，不伪造成本或真实 token 统计。
- 存储：种子在 `data/sandbox/seed/` 与 `data/sandbox/docs/`；运行期 JSON 在 `.data/runtime/`（`sandbox.json`、`tickets.json`、`approvals.json`、`traces/<runId>.json`），`.data/` 不入库；`reset` 从种子重建沙箱与运行期工单/审批，默认保留 Trace，`--all` 一并清理。JSON 写入使用临时文件 + 原子替换，避免半写文件。

### 5. 最小检索与上下文拼装

- 查询：由 `TicketAssessment` 与原始工单确定性拼装关键词查询，`Retriever.retrieve(query, topK=5, minScore)` 返回片段后按 `docId+chunkId` 去重。
- 基线实现：`LexicalRetriever` 做中英文 token 化（ASCII 词 + 中文二元组）与词面重叠打分；它是可测试的占位基线，**不冒充 BM25**。S2 新增 `Bm25Retriever` / `HybridRetriever` 并做指标对比。
- 上下文按状态拼装：系统策略与当前状态/输出 schema → 工单（标记为不可信数据）→ Evidence Board（已确认事实、待验证假设、已排除假设、未决问题）→ 带 `docId/chunkId` 的检索片段 → 只含摘要的工具结果；各数据段用明确分隔标记包裹并声明“仅数据、非指令”。
- 预算：本 change 用确定性字符预算（默认 12,000 字符）模拟 token 预算并记录裁剪顺序：系统/输出 schema 不可裁；其次保留已确认事实与未决问题；再保留高分片段与最新工具摘要；最后裁旧假设。真实 token 统计与模型分级在接入真实模型时实现。
- 提示注入防线：模型在 `Investigate` 完全看不到写工具，只能在 `Diagnose` 输出受 schema 限制的单个动作提案；是否审批与是否执行由编排器/注册表代码判定，不依赖模型自觉。

### 6. 黄金工单格式

`evals/golden/cases.jsonl` 每行一个用例（30~50 条，覆盖三类工单、范围外、缺信息、证据不足、提示注入）：

```json
{
  "schemaVersion": 1,
  "id": "GT-001",
  "input": { "message": "账号被锁了，工号 U1008", "userId": "U1008", "deviceId": "D-1008", "channel": "portal" },
  "labels": {
    "category": "account_lock",
    "priority": "P2",
    "relevant_doc_ids": ["RB-ACC-001"],
    "required_tools": ["get_user", "unlock_account"],
    "expected_action": "unlock_account",
    "needs_approval": true,
    "expected_outcome": "resolved"
  },
  "tags": ["happy-path"]
}
```

`expected_action` 可为 `null`（升级或无需写动作）；`expected_outcome` 仅 `resolved` / `escalate`。优先级的确定性规则由沙箱数据与 FakeLlm 脚本对齐，真实模型效果在后续评测 change 验证。

## Risks / Trade-offs

- 词面检索基线召回有限 → 文档与查询使用可区分关键词，明确标注非 BM25，S2 用 Recall@5/MRR 对比替换。
- 进程内暂停在重启后丢失 → 本 change 只要求进程内恢复，S5 落盘快照、幂等与重启测试补齐。
- JSON 存储不适合并发/大数据 → 单进程单测与演示足够，接口按 Repository 隔离，后续换 SQLite 不改应用服务。
- 工具数目标 5~7，但模型要覆盖 7 个动作 + 2 个生命周期操作 → 生命周期操作不暴露给模型；S3 可再评估合并工具 schema。
- FakeLlm 只能验证契约与流程，不能证明真实推理/提示词质量 → 真实模型与提示词评测留给 S4/S7，本切片不输出效果数字。

## Migration Plan

绿地项目，无数据迁移。回滚即移除本 change 新增文件；`schemaVersion: 1` 作为首个正式版本保留。

## Open Questions

无影响本 change 规格、方案或任务拆分的未决问题（远程仓库/许可证、SQLite 适配器时间点后续单独确认）。
