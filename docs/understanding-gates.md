# 理解关记录

> 每个切片完成后，用问题检查用户是否真正理解**职责、数据流、设计取舍、失败模式与测试**。新记录追加到文末，不覆盖历史。
>
> 规则：先由用户用自己的话回答；AI 再给出反馈（掌握 / 部分掌握 / 需补课）并补充遗漏要点。只记录真实回答与反馈，不代写用户回答。

## 记录索引

| 切片 / 日期     | 问题数 | 状态   | 关联提交  |
| --------------- | ------ | ------ | --------- |
| S1 / 2026-12-17 | 5      | 待回答 | `02db522` |
| bootstrap 2.1–4.2 / 2026-12-22 | 0（改为局部模块讲解） | 已补充局部模块理解 | `ed5f7bc` |

## S1：沙箱数据 + 确定性工具 + FakeLlm 骨架（2026-12-17）

- **关联变更**：`bootstrap-ticket-agent` tasks 1.1–1.3
- **状态**：待回答
- **说明**：用自己的话回答即可，不要求背术语；回答后再补充“用户回答”与“反馈”。

### 问题

1. `Investigate` 阶段 FakeLlm 提议调用 `get_user` 后，这个调用依次经过哪些模块和校验？为什么工具的完整 `data` 不直接进入 Evidence Board / 模型上下文？
   - 考察点：编排器 → FakeLlm 结构化输出 → `ToolRegistry.invoke` 的参数校验 / 阶段白名单 / 审批校验 → 内置工具 → `SandboxStore`；摘要进 Evidence Board，完整数据留存储/Trace，避免上下文膨胀。
2. 为什么“提示词里告诉模型不要调用写工具”不够？代码里是哪两层机制保证 `unlock_account` 在 `Investigate` 阶段不能执行、在 `Act` 阶段没有批准也不能执行？
   - 考察点：模型输出不可信 / 提示注入；`ToolRegistry` 阶段白名单 + `requiresApproval` 与审批记录（工具名、参数）匹配校验；生命周期操作不暴露给模型。
3. 一条 VPN 工单为什么可以不进入 `AwaitApproval`？请写出它从 `Triage` 到 `Closed` 的状态序列，以及 `Verify` 阶段在检查什么、失败时为什么不能进入 `Closed`。
   - 考察点：诊断 `outcome=resolve` 且无高风险动作；状态序列 `Triage → Investigate → Diagnose → Act → Verify → Closed`；`Verify` 读取工单状态确认 `closed`，失败必须升级而非误报解决。
4. `resetRuntimeData` 默认与 `--all` 的区别是什么？为什么 `--all` 必须先加载并校验种子再删除目录？
   - 考察点：默认重建沙箱/工单/审批并保留 Trace；`--all` 连 Trace 一起清空；先校验种子可避免种子异常时误删已有运行期数据（High 审查发现）。
5. FakeLlm 的 `usage` 为什么记录为 `source: "fake"`、`inputTokens/outputTokens/costUsd: null`？这体现了什么原则？
   - 考察点：FakeLlm 不产生真实 token/成本，不能用 0 或编造数字冒充实测；观测字段必须标清来源，真实模型评测再记录真实 usage 与模型/prompt/schema 版本。

### 用户回答

（待用户回答后补充，保留原始回答要点。）

### AI 反馈与补充要点

（待用户回答后补充：掌握情况、遗漏点、是否需要补课。）

## 局部模块理解：bootstrap 2.1–4.2（2026-12-22）

- **背景**：用户反馈一次性回答 S1 的 5 个问题难度较大，改为“一路做到底，然后局部模块理解”。S1 问题保留待回答，不阻塞推进；本节是按模块阅读指南，每次只看一个小模块即可。
- **状态**：已补充局部模块讲解（非考试，不要求一次全部理解）。

### 推荐阅读顺序

`contracts` → `infra` → `tools` → `rag` → `agent/context-builder` → `agent/citation-validator` → `agent/ticket-agent` → `approvals` → `scripts/check-boundaries.mjs`

### 各模块一句话职责

| 模块 | 入口文件 | 职责 |
|---|---|---|
| `contracts` | `contracts/index.ts` | 所有跨模块数据结构与 Zod schema（Ticket、Diagnosis、ApprovalRequest、RunTrace、ToolResult 等），所有版本字段从这里统一定义 |
| `infra` | `infra/index.ts` | 适配器：JSON 原子读写、InMemory 实现、种子/文档加载、`resetRuntimeData` 重置；不包含业务规则 |
| `tools` | `tools/tool-registry.ts`、`tools/builtin/` | 9 个确定性 mock 工具（7 Agent + 2 生命周期）；注册表统一做 Zod 参数校验、阶段白名单、高风险审批匹配校验 |
| `rag` | `rag/lexical-retriever.ts`、`rag/query-builder.ts` | 检索端口与确定性词面基线（明确非 BM25）、查询拼装、文档 chunk；不依赖模型或存储实现 |
| `agent/context-builder.ts` | 同名文件 | 按状态拼上下文；不可信数据分隔/转义；12,000 字符预算与优先级裁剪 |
| `agent/citation-validator.ts` | 同名文件 | 校验 `Diagnosis.evidenceRefs` 只引用本轮检索的 `docId#chunkId`；`resolve` 无证据/无引用视为证据不足 |
| `agent/ticket-agent.ts` | 同名文件 | 主编排器：显式 FSM、有界只读循环、诊断、审批暂停/恢复、执行/验证/收尾、RunTrace 事件记录 |
| `approvals` | `approvals/approval-service.ts` | 审批请求与决定的应用服务：创建 pending、批准/拒绝落盘、重复决定拒绝（`ALREADY_DECIDED`） |
| `scripts` | `scripts/check-boundaries.mjs` | 用 TypeScript AST 检查依赖方向：核心不 import Nest/AI SDK/DB/HTTP/infra/app/cli，Controller 不 import infra，server 不依赖 evals，顶层模块无环 |

### 一条完整数据流（看懂这条就懂一半）

1. `TicketAgent.runTicket(ticketId)` 读取工单 → 标记 `in_progress` → 初始化 RunTrace。
2. `Triage`：`buildAgentContext` 拼提示 → `FakeLlm` 返回 `TicketAssessment`；`out_of_scope` 直接升级。
3. `Investigate`：`buildRetrievalQuery` + `LexicalRetriever` 检索 → 记录 `retrieval`；循环中每次拼上下文、`FakeLlm` 产出工具调用或结束 → `ToolRegistry.invoke` 执行只读工具 → 摘要进 Evidence Board，达最大步数即停止。
4. `Diagnose`：拼上下文 → `FakeLlm` 返回 `Diagnosis` → `validateDiagnosisCitations` 校验引用；非法引用/证据不足/建议升级都走 `escalate`。
5. 若诊断提出高风险动作：`argsSchema` 校验参数 → 创建 pending `ApprovalRequest` → 工单置 `awaiting_approval` → 状态到 `AwaitApproval`、记录 `approval_requested` 并返回 `awaiting_approval`；此时沙箱无副作用。
6. 审批人调用 `ApprovalService.decide` → `agent.resume(runId)` 记录 `approval_decision`：
   - 拒绝：不执行动作，`escalate` 升级工单；
   - 批准：`Act` 带审批记录执行动作 → `Verify` 用只读工具（`get_user` / `get_device`）检查后置条件 → 通过则 `update_ticket` 关闭，失败则升级。
7. 若无需高风险动作：跳过审批（`state_transition` 记录 `approvalSkipped=true`、`approvalSkipReason=no_high_risk_action`）→ `update_ticket` → `Verify` 检查工单状态 → `Closed`。

### 局部自测（任选一个，不用一次答完）

1. **工具边界**：只看 `tools/tool-registry.ts` 的 `invoke` 与 `isAllowedInPhase`，说出为什么 `Investigate` 阶段不能执行 `unlock_account`，以及 `Act` 阶段没有审批记录为什么也不行。
2. **上下文预算**：只看 `agent/context-builder.ts` 的 `dropOrder`，说出预算不足时先裁什么、最后保留什么、为什么系统/schema 不会被裁。
3. **检索引用**：只看 `agent/citation-validator.ts`，说出 `RB-ACC-001#c1` 和 `RB-ACC-001` 哪个能通过校验，以及 `resolve` 但无引用时系统怎么处理。
4. **审批恢复**：只看 `agent/ticket-agent.ts` 的 `AwaitApproval` 分支和 `resume`，说出为什么同一个 run 不能恢复两次、拒绝时为什么沙箱不变。
5. **持久化与重置**：只看 `infra/reset-runtime.ts` 与 `infra/json-run-store.ts`，说出默认 `reset` 与 `--all` 的区别、空/损坏 Trace 文件会报什么错误。
