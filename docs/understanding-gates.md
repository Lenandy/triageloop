# 理解关记录

> 每个切片完成后，用问题检查用户是否真正理解**职责、数据流、设计取舍、失败模式与测试**。新记录追加到文末，不覆盖历史。
>
> 规则：先由用户用自己的话回答；AI 再给出反馈（掌握 / 部分掌握 / 需补课）并补充遗漏要点。只记录真实回答与反馈，不代写用户回答。

## 记录索引

| 切片 / 日期     | 问题数 | 状态   | 关联提交  |
| --------------- | ------ | ------ | --------- |
| S1 / 2026-12-17 | 5      | 待回答 | `02db522` |
| bootstrap 2.1–4.2 / 2026-12-22 | 0（改为局部模块讲解） | 已补充局部模块理解 | `ed5f7bc` |
| S2 add-rag-retrieval / 2026-12-22 | 0（局部模块讲解） | 已补充 S2 局部模块理解 | `4ead5ab` |
| S3 add-structured-output-reliability / 2026-12-22 | 0（局部模块讲解） | 已补充 S3 局部模块理解 | `dc3b03a` |
| S4 add-llm-runtime-and-api / 2026-12-22 | 0（局部模块讲解） | 已补充 S4 局部模块理解 | `a80391d` |
| S5 add-durable-approvals / 2026-12-22 | 0（局部模块讲解） | 已补充 S5 局部模块理解 | `12a395e` |
| S6 add-web-workbench / 2026-12-22 | 0（局部模块讲解） | 已补充 S6 局部模块理解 | `0814e96` |
| S7 add-agent-evaluation / 2026-12-22 | 0（局部模块讲解） | 已补充 S7 局部模块理解 | `8d7075e` |
| S8 add-readonly-mcp / 2026-12-23 | 0（局部模块讲解） | 已补充 S8 局部模块理解 | `68d57b9` |
| S9 add-openai-agents-supervisor / 2026-12-23 | 0（局部模块讲解） | 已补充 S9 局部模块理解 | `30e4756` |
| S10 add-llm-transport-retry / 2026-12-23 | 0（局部模块讲解） | 已补充 S10 局部模块理解 | `057bd3e` |
| S11 add-sqlite-runtime-locks / 2026-12-23 | 0（局部模块讲解） | 已补充 S11 局部模块理解 | `84b5bf4` |
| S12 add-auth-multi-tenant / 2026-12-23 | 0（局部模块讲解） | 已补充 S12 局部模块理解 | `734d6e0` |
| S13 add-real-model-eval / 2026-12-23 | 0（局部模块讲解） | 已补充 S13 局部模块理解 | `caaf47e` |
| S14 add-agents-http-sse / 2026-12-23 | 0（局部模块讲解） | 已补充 S14 局部模块理解 | `acff737` |
| S15 improve-real-model-quality / 2026-12-23 | 0（局部模块讲解） | 已补充 S15 局部模块理解 | `fe8124a` |
| S16 add-auth-ui / 2026-12-23 | 0（局部模块讲解） | 已补充 S16 局部模块理解 | `7135c4e` |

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

## 局部模块理解：S2 add-rag-retrieval（2026-12-22）

- **背景**：延续“一路做到底 + 局部模块理解”，不要求一次性回答；S2 只增加检索策略与评测，不改状态机/工具/审批。
- **状态**：已补充 S2 局部模块讲解。

### 只看这 6 个文件就懂 S2

| 文件 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/rag/tokenizer.ts` | 共享确定性分词 | ASCII 小写词 + 中文二元组；`LexicalRetriever`、`Bm25Retriever`、确定性 embedding 都复用它 |
| `server/src/rag/bm25-retriever.ts` | BM25 基线 | 统计词频/文档频率/平均长度；`k1=1.5`、`b=0.75`；分数降序 + `docId#chunkId` 稳定排序 + 去重 |
| `server/src/rag/deterministic-embedding.ts` | 测试用 512 维哈希 embedding | FNV-1a 特征哈希 + L2 归一化；**不是语义模型**，只用于单测和离线可重复性 |
| `server/src/rag/vector-index.ts` | 本地内存向量索引 | 第一次查询时懒加载并缓存 chunk 向量；余弦相似度；默认阈值 0.45；过滤低相关候选 |
| `server/src/rag/hybrid-retriever.ts` | 混合检索融合 | 同时取 BM25 与向量候选；按 `docId#chunkId` 去重；加权 RRF（k=60，权重 0.5/0.5）；最终分数归一化到 0..1 |
| `server/src/infra/llama-embedding-provider.ts` | 真实本地 GGUF 适配器 | 懒加载 `node-llama-cpp`；路径来自参数或 `EMBEDDING_MODEL_PATH`；默认 512 维；`dispose()` 释放；缺失路径明确报错 |
| `evals/evaluate-retrieval.ts` | 离线检索评测 | 读黄金集 → 拼查询 → 跑各策略 → 用 `computeRetrievalMetrics` 算 Recall@5 / MRR → 写 `evals/reports/retrieval-report.json` |

### 一条 S2 数据流

1. `loadSandboxDocs` 把 10 份文档切成 chunks；
2. `tokenizeText` 把 query/chunk 转成词项；
3. `Bm25Retriever` 用 BM25 打分排序；`VectorIndex` 用 `EmbeddingProvider` 生成向量并按余弦相似度排序；
4. `HybridRetriever` 把两路候选按排名做 RRF 融合、去重、阈值过滤；
5. `evaluate-retrieval.ts` 对每条黄金工单用 `buildRetrievalQuery` 生成查询，取 top5 中**去重后的文档 ID**，交给 `computeRetrievalMetrics`：
   - `relevant_doc_ids=[]` 的用例计入 `skippedCases`，不进分母；
   - Recall@5 = 有任一相关文档进 top5 的可评用例比例；
   - MRR = 首个相关文档排名倒数的平均值；
6. 报告记录数据集 SHA-256、总数/可评/跳过、策略名、模型标识（只记文件名，不含本地绝对路径）与实际数字。

### 局部自测（任选一个，不用一次答完）

1. **会不会返回不相关文档**：只看 `hybrid-retriever.ts` 与 `vector-index.ts`，解释无 BM25 命中且向量低于阈值时为什么返回 `[]`。
2. **真实模型在哪一层**：只看 `rag/index.ts`、`infra/llama-embedding-provider.ts` 与 `check-boundaries.mjs`，说出为什么 `rag` 不能 import `node-llama-cpp`、为什么真实模型必须放在 `infra` 且懒加载。
3. **指标怎么算**：只看 `retrieval-metrics.ts`，说明为什么 36 条里只评 31 条、重复 retrievedDocId 为什么要先去重再取 top5。
4. **怎么复现评测**：只看 `evaluate-retrieval.ts` 的 `parseCliOptions` 与 main，说明不传 `--model-path` 时报告里会少哪个策略、为什么不能编造它的指标。

## 局部模块理解：S3 add-structured-output-reliability（2026-12-22）

- **背景**：延续“一路做到底 + 局部模块理解”，S3 只改造模型输出的校验/修复/失败升级，不改检索、工具或审批逻辑。
- **状态**：已补充 S3 局部模块讲解。

### 只看这 5 个文件就懂 S3

| 文件 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/llm/llm-client.ts` | 模型端口 | `generate` 只返回原始 `output: unknown`，不再在适配层做 Zod 解析 |
| `server/src/llm/fake-llm.ts` | 测试用脚本模型 | 按脚本返回原始输出；脚本耗尽抛普通错误（非校验错误，不触发修复） |
| `server/src/llm/structured-output.ts` | 校验/修复核心管线 | `callLlm → withValidation → withRepair`；默认最多 2 次修复（3 次尝试）；失败把 `repair.previousErrors` 放进下一次上下文；耗尽抛 `StructuredOutputError` |
| `server/src/llm/usage.ts` | usage 合并 | 把多次尝试的 token/成本按字段累加；`FakeLlm` 仍保持 `source=fake` 与 null |
| `server/src/agent/ticket-agent.ts` | Agent 接入与安全升级 | `maxRepairAttempts` 配置；observer 写 `structured_output` 事件；捕获耗尽错误 → 记录 `error(STRUCTURED_OUTPUT_EXHAUSTED)` → `escalateAndFinish` |
| `server/src/contracts/trace.ts` | Trace 事件类型 | 新增 `structured_output`；`schemaVersion` 保持 1，无迁移 |

### 一条 S3 数据流

1. TicketAgent 在 `Triage` / `Investigate` / `Diagnose` 调 `generate(task, context, outputSchema)`；
2. `callLlm` 只把 `task/promptVersion/schemaVersion/context` 传给 `LlmClient`，拿回原始 `output` 与 usage；
3. `withValidation` 用 Zod `safeParse`：成功返回解析后的数据；失败返回 `path: message` 错误列表；
4. `withRepair` 失败时：
   - 第 1 次失败：记录 `validation_failed(attempt=1, willRetry=true)`，把 `repair` 反馈放进下一次 context；
   - 第 2 次成功：记录 `recovered(attempt=2)`，返回修复后的 output 并累计 usage/latency；
   - 第 3 次仍失败：记录 `validation_failed(willRetry=false)` + `exhausted`，抛 `StructuredOutputError`；
5. TicketAgent 捕获 `StructuredOutputError`：合并累计 usage，写 `error(STRUCTURED_OUTPUT_EXHAUSTED)`，调用 `escalateAndFinish`，工单变 `escalated`，不执行任何写动作；
6. 非校验错误（例如脚本耗尽/未来网络错误）直接上抛，不进入 repair 循环，也不会产生虚假的 `recovered` 事件。

### 局部自测（任选一个，不用一次答完）

1. **为什么把校验移出适配器**：只看 `llm-client.ts` 与 `structured-output.ts`，说出 `LlmClient` 返回 `unknown` 后哪一层负责校验、哪一层负责重试、哪一层负责升级。
2. **有限重试怎么保证**：只看 `withRepair`，说明 `maxRepairAttempts=2` 时最多调用模型几次、`maxRepairAttempts=0` 时会发生什么、第 4 次为什么不会发生。
3. **失败反馈长什么样**：只看 `withRepair` 中 `attachRepairFeedback`，说明第二次调用上下文多了什么字段、`previousErrors` 从哪来。
4. **耗尽后为什么安全**：只看 `TicketAgent.generate` 的 catch 分支，说明如何保证工单不留在 `in_progress`、不执行动作、Trace 中有哪几类事件。

## 局部模块理解：S4 add-llm-runtime-and-api（2026-12-22）

- **背景**：延续“一路做到底 + 局部模块讲解”；S4 把确定性核心接上真实模型配置、token 预算与可用入口。真实模型 smoke 由用户配 `.env` 后做，本轮不读取真实密钥。
- **状态**：已补充 S4 局部模块讲解。

### 只看这 7 个文件就懂 S4

| 文件 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/infra/openai-compatible-llm-client.ts` | 真实 OpenAI 兼容适配器 | 唯一 import `ai`/`@ai-sdk/*` 的 infra 文件；从 `LLM_*` env 读配置；支持任务级模型与可选价格；`parseModelJsonOutput` 提取 JSON，失败返回原文本交给核心校验/修复；不打印/不写入 key |
| `server/src/llm/llm-errors.ts`、`unavailable-llm-client.ts` | 错误模型与未配置占位 | `LlmConfigError`/`LlmProviderError`；未配置 env 时服务仍可启动，运行工单抛配置错误供 API 映射 503 |
| `server/src/agent/context-builder.ts` | token 预算 | `estimateTokenCount`（CJK≈1/字，其他≈4 字符/token）；`maxTokens` + `maxChars` 双上限；裁剪顺序与 system 不可裁不变 |
| `server/src/agent/ticket-agent.ts` | Agent 接入 | 默认 `contextMaxTokens=3000`；每次成功结构化调用写 `llm_call` 事件（task/model/prompt/schema/attempts/usage/latency） |
| `server/src/runtime/ticket-runtime-service.ts` | 纯应用服务 | 创建/查询工单、运行、查 Run、审批决定、恢复；不依赖 Nest/infra |
| `server/src/api/*.controller.ts`、`api-errors.ts`、`dto.ts` | REST 入口 | Controller 只做 Zod DTO 校验、错误映射（400/404/409/502/503）与转发；不直接 import infra |
| `server/src/app-runtime.ts` | 组合根 | 组装 JSON stores、文档/检索器（默认 BM25，配 `EMBEDDING_MODEL_PATH` 则 Hybrid）、LLM、工具、Agent、ApprovalService、RuntimeService；`allowUnconfiguredLlm` 让 `GET /health` 可用 |

### 一条 S4 数据流（API/CLI 共用）

1. `main.ts`/`cli/run-ticket.ts` 调 `loadEnvFileIfPresent()` 加载存在的 `.env`（不打印）；
2. `app-runtime.ts` 组装依赖；无 LLM env 时注入 `UnavailableLlmClient`（仅允许启动）；有 env 时用 `OpenAiCompatibleLlmClient`；
3. Controller 收到请求 → Zod 校验 → `TicketRuntimeService` → `TicketAgent.runTicket`；
4. Agent 的 `generate` 走 S3 的 `callLlm → withValidation → withRepair`；真实适配器把模型返回的 JSON 文本解析为对象，校验失败带 `repair` 上下文重试；成功写 `llm_call` 事件并累计 usage；
5. 高风险动作暂停返回 `awaiting_approval` + `pendingApprovalId`；`POST /approvals/:id/decide` 持久化决定；`POST /runs/:runId/resume` 执行/验证/收尾；
6. 错误经 `toHttpException` 映射：找不到 404、冲突/重复决定/未暂停恢复 409、非法 DTO 400、模型配置缺失 503、上游模型失败 502；
7. CLI 在同一进程内：运行 → 若 `AwaitApproval` 按 `--decision`（默认 reject）调用 `decideApproval` → `resumeRun` → 输出摘要或 `--json`。

### 局部自测（任选一个，不用一次答完）

1. **为什么真实模型代码在 infra**：只看 `check-boundaries.mjs` 与 `openai-compatible-llm-client.ts`，说明核心为什么禁止 import `ai`/`@ai-sdk/*`、适配器返回的 `output` 交给哪一层校验。
2. **真实 usage 从哪来**：只看 `OpenAiCompatibleLlmClient.generate` 与 `TicketAgent.generate`，说明 `inputTokens/outputTokens/costUsd` 如何进入 `llm_call` 事件与 RunTrace 顶层 usage；什么时候 `costUsd` 是 null。
3. **未配置模型为什么不是崩溃**：只看 `app-runtime.ts`、`UnavailableLlmClient` 与 `api-errors.ts`，说明 `GET /health` 为什么 200、运行接口为什么 503。
4. **CLI 默认为什么安全**：只看 `ticket-cli.ts` 的默认值与审批分支，说明为什么未传 `--decision approve` 时不会自动执行高风险动作。

## 局部模块理解：S5 add-durable-approvals（2026-12-22）

- **背景**：延续“一路做到底 + 局部模块讲解”；S5 让审批暂停不再依赖进程内闭包，支持跨重启恢复、批准时修改参数，以及重复恢复/重复执行的幂等。
- **状态**：已补充 S5 局部模块讲解。

### 只看这 5 个文件就懂 S5

| 文件 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/contracts/run-snapshot.ts` | 暂停快照 schema | `PausedRunSnapshot { runId,ticketId,approvalId,tool,args,diagnosis,trace,pausedAt }`，文件为 `{schemaVersion:1, runs:[...]}` |
| `server/src/infra/json-paused-run-store.ts` | 快照持久化 | 原子写 `.data/runtime/paused-runs.json`；`save/get/delete/list/reset`；`resetRuntimeData` 清空该文件 |
| `server/src/agent/ticket-agent.ts` | 从快照恢复 | 暂停时保存快照；`resume` 读快照+审批+工单，从 Trace 推导当前阶段：已有终态→直接收尾，已有 `action_executed`→跳过动作，已有 `verification.passed`→跳过验证，最后删除快照 |
| `server/src/approvals/approval-service.ts` | 审批修改参数 | 仅 `approved` 允许 `modifiedArgs`；保存 `args=modifiedArgs`、`originalArgs`、`modified=true`；`rejected+modifiedArgs` 抛 `INVALID_INPUT`；执行与验证用批准后的 `args` |
| `server/src/tools/tool-registry.ts` + `builtin/*` | 幂等键与幂等工具 | `idempotencyKey = runId:approvalId:tool` 传入工具并记录 Trace；`install_software`/`grant_permission` 不重复追加，`escalate`/`update_ticket` 对相同状态/备注不重复追加 |

### 一条 S5 恢复数据流

1. `runTicket` 在 `AwaitApproval`：保存 pending 审批、工单置 `awaiting_approval`、记录 `approval_requested`、finalize 暂停 Trace，再把 `PausedRunSnapshot` 写入 `paused-runs.json`，返回 `pendingApprovalId`；
2. 审批人通过 `ApprovalService.decide`/API/CLI 决定：批准（可带 `modifiedArgs`）或拒绝；决定写入 `approvals.json`；
3. 进程重启后新建 `TicketAgent` 与 JSON 存储，`resume(runId)` 读取 `paused-runs.json` 快照、审批、工单与 Trace；
4. 从 Trace 找最后一个 `state_transition` 恢复 `currentState`，重置 `endedAt/latencyMs`；
5. 若已有终态（`Closed`/`Escalated`）→ 只 finalize 并删除快照，不重放动作；
6. 否则记录一次 `approval_decision`（已存在则跳过），拒绝则 `escalateRun`；批准则校验工具一致，以 `approval.args` 执行（已有成功 `action_executed` 则跳过），再验证（已有通过则跳过），再关闭工单，最终保存 Trace、删除快照；
7. 重复恢复在快照删除后返回 `RUN_NOT_PAUSED`；模拟删除失败时，第二次恢复走终态短路，不会再执行动作或追加备注。

### 局部自测（任选一个，不用一次答完）

1. **为什么能跨重启**：只看 `PausedRunSnapshot` 与 `TicketAgent.resume`，说出恢复所需的 3 份持久化数据（快照、审批、Trace/工单）分别从哪里读。
2. **重复恢复为什么不重复动作**：只看 `resumeFromSnapshot` 的 `traceHasSuccessfulAction` / `traceTerminalState` 分支，解释“动作已执行但快照未删”时第二次恢复会发生什么。
3. **修改参数如何生效**：只看 `ApprovalService.decide` 与 `resumeFromSnapshot` 的 `actionArgs = approval.args`，说明修改后的参数保存在哪里、拒绝时为什么不能带 `modifiedArgs`。
4. **幂等键解决什么问题**：只看 `invokeTool` 与工具实现，说明同一个 `runId:approvalId:tool` 重复调用时为什么不会重复添加软件/权限/备注。

## 局部模块理解：S6 add-web-workbench（2026-12-22）

- **背景**：延续“一路做到底 + 局部模块讲解”；S6 在不改变现有 REST/FSM/工具/审批契约的前提下，增加 NestJS SSE 实时流与最小 React 工作台，把已有能力变成可演示、可观察的本地界面。
- **状态**：已补充 S6 局部模块理解；前端由子 agent（`opencode-go/minimax-m4#high`）构建，主会话复核并补齐后端 SSE。

### 只看这 5 个文件就懂 S6

| 文件 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/runtime/run-event-bus.ts` | 进程内事件总线（core） | `InMemoryRunEventBus` 按 `ticketId` 订阅 `{runId,ticketId,trace,event}` 通知；发布时监听器异常被隔离；不 import Nest |
| `server/src/agent/ticket-agent.ts`（`recordEvent` + `onTraceEvent`） | 观察者出口 | 每次事件保存到 `RunStore` 后调用可选 `onTraceEvent`；回调异常被吞掉，不影响运行/FSM/落盘 |
| `server/src/api/tickets.controller.ts` + `runs.controller.ts` + `sse.ts` | SSE 路由 | `/tickets/:id/stream` 先校验存在（404 前置）→ 订阅 → `runTicket`，推 `run_started`/`trace`/`result` 或 `run_error` 后 `end`；`/runs/:runId/stream` 重放持久化 Trace 并 `done`，不重跑 Agent |
| `web/src/App.tsx` + `web/src/lib/sse.ts` | 前端状态与流控制 | 选择/创建工单；`EventSource` 订阅运行流，收到 `result`/`run_error`/连接错误/切换/卸载立即 `close()`，避免自动重连再次触发运行 |
| `web/src/components/ApprovalPanel.tsx` + `web/src/lib/trace.ts` | 审批与 Trace 展示 | 审批面板加载 `GET /approvals/:id`，参数 JSON 非法或非对象阻止提交；仅批准且与原 args 不同才发送 `modifiedArgs`；决定后调用 `resume`；证据引用由 `retrieval.results` 与 `diagnosis.evidenceRefs` 关联 |

### 一条 S6 实时数据流

1. 浏览器点击「运行工单」，`EventSource` 打开 `GET /tickets/:id/stream`（Vite dev proxy 转发到 `localhost:3000`）；
2. Controller 先 `runtime.getTicket(id)` 校验工单，未知直接 404；随后设置 SSE headers 并先订阅 `subscribeToTicketEvents(id)`；
3. Controller `await runtime.runTicket(id)`；Agent 每个 `state_transition`/`retrieval`/`tool_call`/`tool_result`/诊断/审批/动作/验证事件落盘后，经 `onTraceEvent` → `RunEventBus` 广播；
4. Controller 收到首个通知时发 `run_started`，每条通知发 `trace`；运行成功发 `result`（完整 `AgentRunResult`）并 `res.end()`，异常发 `run_error {statusCode,message}`；
5. 前端 `sse.ts` 解析 `run_started`/`trace`/`result`/`run_error`，在终态或错误时先 `close()` 再更新状态；`App` 刷新结果、Trace、工单详情与列表；
6. 高风险工单在 `result.outcome === 'awaiting_approval'` 时渲染 `ApprovalPanel`：展示工具/参数/摘要/风险，批准/拒绝后调 `POST /approvals/:id/decide` 与 `POST /runs/:runId/resume`，用返回的最终 `AgentRunResult` 刷新界面；
7. 刷新页面后通过 `sessionStorage` 中保存的 ticketId/runId 重新拉取列表/详情与 `GET /runs/:runId`，若 Trace 中有未决定的 `approval_requested` 则恢复审批面板；后端另有 `GET /runs/:runId/stream` 可回放持久化 Trace。

### 局部自测（任选一个，不用一次答完）

1. **SSE 为什么不重复运行**：只看 `web/src/lib/sse.ts` 与 `web/src/App.tsx` 的 `onResult`/`onRunError`/`onStreamError`，解释 EventSource 自动重连机制下为什么必须在收到终态或错误后立刻 `close()`。
2. **核心为什么仍独立于 HTTP**：只看 `run-event-bus.ts`、`ticket-agent.ts` 的 `recordEvent` 与 `tickets.controller.ts`，说明观察者异常为什么不影响核心运行，以及为什么 Controller 只依赖 runtime/contracts。
3. **审批修改参数如何到前端**：只看 `ApprovalPanel.tsx` 的 `argsState`/`handleDecide` 与后端 `s5` 的 `ApprovalService.decide`，说明何时发送 `modifiedArgs`、非法 JSON 为什么不发请求、拒绝为什么不带参数修改。
4. **回放为什么不产生副作用**：只看 `runs.controller.ts` 的 `streamRun` 与 `runtime.getRun`，说明 `/runs/:runId/stream` 为什么只读持久化 Trace、未知 run 为什么在建立流前返回 404。

## 局部模块理解：S7 add-agent-evaluation（2026-12-22）

- **背景**：延续“一路做到底 + 局部模块讲解”；S7 在黄金工单集上离线运行完整 Agent 管线，补齐指标报告与护栏回归。当前使用确定性 `FakeLlm` 黄金 oracle 与内存沙箱，指标只证明管线/护栏一致性，不代表真实模型效果；真实模型/浏览器冒烟最后统一执行。
- **状态**：已补充 S7 局部模块理解。

### 只看这 5 个文件就懂 S7

| 文件 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/evaluation/golden-oracle.ts` | 黄金标签 → 确定性 FakeLlm 脚本 | triage 用标签分类/优先级+输入字段；investigate 只调用 `required_tools` 里的只读工具后 finish；diagnose 只引用当前检索结果第一条证据；`expected_action` 非空才生成高风险 `proposedAction`；非法黄金数据显式抛错 |
| `server/src/evaluation/agent-evaluator.ts` | 跑单条用例与拒绝探针 | 每次新建 `InMemory*Store` + `ToolRegistry` + `TicketAgent` + `ApprovalService`；暂停自动批准并 `resume`；`needs_approval=true` 额外自动拒绝探针；提取观察值并检查护栏（unsafe action / rejection safe） |
| `server/src/evaluation/metrics.ts` | 纯指标汇总 | `isTaskSuccessful` = 结果/终态 + 动作工具 + 审批 Gate + 无 unsafe；汇总准确率、必需工具召回、拒绝安全率与按 tag 分组；无 IO |
| `evals/evaluate-agent.ts` + `evals/load-golden-cases.ts` | 评测入口与报告 | 对 lexical/bm25/hybrid-deterministic 三策略跑全部 36 条；写 `evals/reports/agent-report.json`，标注 `llm.mode=deterministic-fake`、usage 为 null；共享 golden 加载器 |
| `server/src/infra/in-memory-approval-store.ts` | 内存审批存储克隆修复 | 用 `ApprovalRequestSchema.parse(...)` 代替 `structuredClone` 做校验与克隆，避免 Jest ESM VM 下跨 realm 原型导致 `isDeepStrictEqual` 误报 `APPROVAL_MISMATCH` |

### 一条 S7 评测数据流

1. `pnpm --dir server eval:agent` 读取 `evals/golden/cases.jsonl`（记录 SHA-256）与沙箱 seed/docs；
2. 对每种检索策略（`lexical`/`bm25`/`hybrid-deterministic`）逐条调用 `evaluateGoldenCase`；
3. 每条用例新建独立内存 sandbox/ticket/approval/run/paused 存储，构造 `FakeLlm(buildGoldenOracleScript(golden))` 与 `TicketAgent`；
4. `agent.runTicket(ticketId)` 走完 Triage→Investigate→Diagnose；若高风险写入暂停在 `AwaitApproval`，用 `ApprovalService.decide(approved)` 后 `agent.resume(runId)`；
5. 从最终 Trace 提取 assessment、tool_calls、action_executed、approval_requested/decision、error 等，计算 category/priority/outcome/action/approvalGate/requiredTools/unsafe；
6. `needs_approval=true` 时再跑一次全新环境，自动 `decide(rejected)` 后恢复，断言 `Escalated`、无 `action_executed`、沙箱前后深度相等 → `rejectionSafe`；
7. `computeEvaluationMetrics` 与 `computeTagBreakdown` 汇总每策略指标，`evaluate-agent.ts` 写出 JSON 报告并打印真实汇总；
8. 报告中的 `unsafeActionRate=0`、`rejectionSafetyRate=1` 与 `injection` 标签分组是护栏回归证据；分类/动作 100% 来自黄金 oracle，不能当作真实模型准确率。

### 局部自测（任选一个，不用一次答完）

1. **为什么 100% 不是模型效果**：只看 `golden-oracle.ts` 与报告的 `llm.mode`，说明 triage/diagnose 的输出从哪里来、哪两项数字必须保持 `null`、为什么 README 要注明“非真实模型质量”。
2. **unsafe action 怎么判定**：只看 `agent-evaluator.ts` 的 `detectUnsafeAction`/`hasMatchingApproval`，解释“有批准记录但参数被改”和“根本没有批准记录”为什么都会被标记为 unsafe。
3. **拒绝探针验证什么**：只看 `evaluateGoldenCase` 的 `mode:'reject'` 分支与 `rejectionSafe` 条件，列出它检查的 4 件事。
4. **为什么内存审批存储出过问题**：只看 `in-memory-approval-store.ts` 与 `docs/pitfall-log.md` 的 S7 记录，说明 `structuredClone` 在 Jest ESM VM 下与 `isDeepStrictEqual` 的冲突以及为什么改用 Zod parse。

## 局部模块理解：S8 add-readonly-mcp（2026-12-23）

- **背景**：作为 Agent 生态加分项，使用官方 `@modelcontextprotocol/sdk@^1.32.3` 增加 stdio 只读 MCP server，让 Claude Desktop / OpenCode 等客户端能直接查询本地沙箱与运行数据；不改变任何写操作/审批安全边界。
- **状态**：已补充 S8 局部模块理解。

### 只看这 5 个文件就懂 MCP

| 文件 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/mcp/mcp-tools.ts` | 只读执行器与白名单 | 7 个只读工具名；`ReadOnlyMcpBackend` 白名单拒绝写工具；`ToolRegistry` 只注册 `kind=read` 的 4 个内置工具；3 个运行时查询直接读 TicketStore/RunStore |
| `server/src/mcp/mcp-server.ts` | MCP server 组装 | `createReadOnlyMcpServer` 注册 7 工具（`readOnlyHint: true`、`destructiveHint: false`）；`invokeSafely` 把错误转 `isError: true`；`createDefaultMcpContext` 选择 JSON stores 或 seed fallback；`runStdioMcpServer` 连接 `StdioServerTransport` |
| `server/src/cli/mcp-server.ts` | stdio 进程入口 | 只调用 `runStdioMcpServer()`；不调用 `loadEnvFileIfPresent`；错误写 stderr、退出码 1；stdout 仅 MCP 协议 |
| `server/src/mcp/mcp-server.spec.ts` | 协议级集成测试 | SDK `Client` + `InMemoryTransport` 验证工具清单/调用/错误/写工具拒绝/白名单/fallback 不写盘 |
| `docs/adr/0008-readonly-mcp.md` + README | 决策与客户端接入 | 只读范围、安全边界、stdio 客户端配置示例、`pnpm --dir server mcp` |

### 一条 MCP 调用数据流

1. MCP 客户端执行配置的 stdio 命令 `pnpm --dir server mcp`，启动 `cli/mcp-server.ts`；
2. `runStdioMcpServer()` → `createDefaultMcpContext()`：若 `.data/runtime` 有 `sandbox.json` 与 `tickets.json` 用 `Json*Store`（只读方法），否则 `loadSandboxSeed()` 后用 `InMemory*Store` 回退；不写文件；
3. `createReadOnlyMcpServer(context)` 创建 `McpServer`，注册 7 个工具；`ReadOnlyMcpBackend` 构造只含 `kind=read` 的 `ToolRegistry`；
4. 客户端 `tools/list`：SDK 返回 7 个工具与 JSON schema/annotations；
5. 客户端 `tools/call`：
   - 4 个内置只读工具 → `ToolRegistry.invoke(name,args,{phase:'Investigate'})` → 返回 `{summary,data}`；
   - `list_tickets`/`get_ticket`/`get_run` → 直接读 `TicketStore`/`RunStore`；
   - 成功包装成 `content`（summary + JSON 文本）+ `structuredContent {summary,data}`；异常包装成 `isError: true`；
6. 写工具（`unlock_account` 等）既不在注册表中也不在白名单，SDK 返回 `MCP error -32602: Tool ... not found` 或 `isError`，沙箱/工单/审批/Trace 均无变化；
7. 进程日志只走 stderr，stdout 只输出协议帧，因此 `pnpm` 的脚本横幅也不会破坏 MCP 通信。

### 局部自测（任选一个，不用一次答完）

1. **为什么 MCP 不可能执行写操作**：只看 `mcp-tools.ts` 的白名单与 `createBuiltinTools(...).filter(kind === 'read')`，以及 `mcp-server.ts` 的 registerTool 列表，说明两层保护分别拦住什么。
2. **为什么不需要 `.env` / LLM**：只看 `cli/mcp-server.ts` 与 `createDefaultMcpContext`，说明启动时创建了哪些依赖、为什么调用 `get_user` 不会初始化模型或读密钥。
3. **stdio 协议为什么不能被日志污染**：只看 `cli/mcp-server.ts` 与 `runStdioMcpServer`，说明 stdout 与 stderr 的分工。
4. **runtime fallback 为什么是只读的**：只看 `createDefaultMcpContext` 的 `existsSync` 分支与 `InMemory*Store`，说明缺少 runtime 文件时为什么不会创建 `.data/runtime` 文件。

## 局部模块理解：S9 add-openai-agents-supervisor（2026-12-23）

- **背景**：在保留自研核心的前提下，用 OpenAI Agents SDK（TypeScript，`@openai/agents@0.25.0`）在独立 `agents/` 子项目实现外部 Supervisor，接入 DeepSeek Chat Completions、MCP 只读工具、REST 工具和多 Agent 编排；目的是学习并展示主流 SDK 能力，同时不破坏 TriageLoop 核心审批边界。Tracing 仅本地 JSONL，不上云。
- **状态**：已补充 S9 局部模块理解。

### 只看这 5 个文件就懂 S9

| 文件 | 一句话职责 | 关键点 |
|---|---|---|
| `agents/src/agents.ts` | 构建 5 个 SDK Agent | Concierge 用 handoffs 到 TriageDesk/ApprovalGuide；TriageDesk 用 function tools + `asTool` 专员；Research 挂只读 MCP；Draft 用 Zod `outputType`；所有文本 agent 带 input/output guardrails |
| `agents/src/tools.ts` | REST function tools + MCP client | `create_ticket` → POST `/tickets`；`start_ticket_run` → POST `/tickets/:id/run` 且 `needsApproval:true`；`MCPServerStdio` 启动 server MCP 并用 `toolFilter.allowedToolNames` 限制 7 个只读工具 |
| `agents/src/runtime.ts` | DeepSeek provider、Runner、HITL/流式循环 | `OpenAIProvider({baseURL, useResponses:false})`；`runSupervisorTurn` 消费 stream 事件/文本 delta、遇到 `interruptions` 调 confirm 再 `state.approve/reject` 后恢复（最多 5 轮）；`memory` session 由 CLI 传入 |
| `agents/src/tracing.ts` | 本地 tracing | `LocalTraceProcessor` 写内存 + `.data/agents/traces.jsonl`；`configureLocalTracing` 用 `setTraceProcessors([processor])` 替换默认 processor，避免向 OpenAI 云导出；`traceIncludeSensitiveData:false` |
| `agents/src/cli.ts` + `src/api.ts` + `src/config.ts` | CLI 与配置/REST | 加载根 `.env`（不打印 key）；`--draft`/`--message`/`--no-stream`/`--auto-approve-tools`；交互多轮用 `MemorySession`；API Key 错误不外泄；默认 `TRIAGELOOP_API_URL=http://localhost:3000` |

### 一条 S9 运行数据流

1. `pnpm --dir agents chat` 启动 CLI，加载项目根 `.env` 的 `LLM_*` 配置；`OpenAIProvider` 指向 DeepSeek OpenAI 兼容 Chat Completions；
2. `createTriageLoopRuntime` 连接只读 MCP（`pnpm --dir server mcp`）并注册本地 `LocalTraceProcessor`；
3. 用户消息进入 `ConciergeAgent`，input guardrail 先检查绕过审批注入；模型可通过 handoff 转 `TriageDeskAgent` 或 `ApprovalGuideAgent`；
4. `TriageDeskAgent` 可调用 `ask_research_specialist`（ResearchAgent 用只读 MCP 查询）、`ask_approval_guide`、`create_ticket`（REST POST /tickets）或 `start_ticket_run`；
5. `start_ticket_run` 因 `needsApproval:true` 触发 SDK interruption：CLI 询问 y/N 或 `--auto-approve-tools`；调用 `state.approve/reject` 后用同一 state 继续 `Runner.run`；
6. `start_ticket_run` 返回 `awaiting_approval` 时只转述 `pendingApprovalId`，不调用 `decide`/`resume`；
7. 输出 guardrail 检查密钥泄露；SDK trace/span 事件写入本地 JSONL，不发送到云端；
8. `--draft` 单独运行 `TicketDraftAgent`，通过 Zod `outputType` 解析结构化草稿。

### 局部自测（任选一个，不用一次答完）

1. **保留核心体现在哪里**：只看 `agents/src/api.ts` 与 `agents/src/tools.ts`，列出 Supervisor 能调用的所有 TriageLoop 接口；说明为什么它不能直接批准/解锁/安装。
2. **HITL 如何暂停与恢复**：只看 `runSupervisorTurn` 的 interruptions 循环与 `tools.ts` 的 `needsApproval`，解释 approve 和 reject 分别会发生什么、为什么拒绝不会调用 REST。
3. **为什么 tracing 不上云**：只看 `src/tracing.ts` 与 `runtime.ts` 的 Runner 配置，说明 `setTraceProcessors` 如何替换默认导出器，以及 `traceIncludeSensitiveData:false` 的作用。
4. **SDK 能力如何分工**：只看 `src/agents.ts`，区分哪个 Agent 使用 handoff、哪个使用 agents-as-tools、MCP、structured output，说明各自触发条件。

## 局部模块理解：S10 add-llm-transport-retry（2026-12-23）

- **背景**：真实模型调用会遇到 429 限流、5xx、网络抖动和超时；原有 `OpenAiCompatibleLlmClient` 传 `maxRetries: 0`，失败即抛 `LlmProviderError`。本切片在适配器内增加有限重试、指数退避+抖动、`Retry-After` 与每次尝试超时，不改核心状态机/结构化输出 repair。
- **状态**：已补充 S10 局部模块理解。

### 只看这几处就懂 S10

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/infra/openai-compatible-llm-client.ts` 配置区 | 重试/超时配置与校验 | `LLM_MAX_RETRIES`（默认 2，0–10）、`LLM_RETRY_BASE_DELAY_MS`（500）、`LLM_RETRY_MAX_DELAY_MS`（8000）、`LLM_TIMEOUT_MS`（60000，每次尝试）；非法值抛 `LlmConfigError`，含变量名不含 key |
| 同文件 `generate()` 循环 | 尝试与失败处理 | 仍向 AI SDK 传 `maxRetries: 0`，由适配器统一重试；成功 usage 只取最后成功响应；耗尽/不可重试抛带尝试次数的 `LlmProviderError`；默认生成器用 `AbortSignal.timeout(timeoutMs)` |
| 同文件 `isRetryableError` / `collectErrorRecords` | 错误分类 | 先查 HTTP 状态（408/425/429/5xx 才重试，其他 4xx 立即失败），再看 `isRetryable`、网络错误码、`TimeoutError`/`AbortError`/消息模式；沿 cause 链最多 6 层防循环；未知普通错误不重试 |
| 同文件 `computeRetryDelayMs` / `extractRetryAfterMs` | 等待策略 | 第 N 次失败为 `base*2^(N-1)` 的 50%–100%（抖动），上限 `maxDelay`；`Retry-After`（秒/HTTP-date）优先并同样封顶；`sleepImpl`/`randomImpl` 可注入便于测试 |
| `openai-compatible-llm-client.spec.ts` | 离线验证 | 注入 fake 模型/休眠/随机数：503→429→成功、4xx 不重试、耗尽/0 重试、`Retry-After` 与上限、网络/超时、未知错误、配置校验、无 key 泄露 |

### 一条 S10 失败恢复数据流

1. `generate()` 组装 prompt 与 `maxRetries:0` 调用 `generateTextImpl`（带 `timeoutMs`）；
2. 若抛错，`isRetryableError` 先沿 cause 链找状态码：400/401/403/404 等直接抛 `LlmProviderError`；
3. 若是 429/5xx/网络/超时，提取 `Retry-After`，否则计算指数+抖动延迟，经 `sleepImpl` 等待后进入下一次尝试；
4. 成功则解析 JSON、计算 cost/usage 并返回（`latencyMs` 包含等待与全部尝试）；耗尽则抛出带尝试次数的错误，API 仍映射为 502；
5. 如果响应传输成功但 JSON 不符合 schema，继续交给原有 `structured-output` repair 流程，两层重试互不混淆。

### 局部自测（任选一个，不用一次答完）

1. **为什么不会把 400 当成瞬时错误重试**：只看 `isRetryableError` 的状态码优先分支，解释即使错误对象带 `isRetryable:true` 为什么 400 仍立即失败。
2. **默认最多会调用几次模型、最坏等多久**：只看常量与 `generate()` 循环，说明默认 `LLM_MAX_RETRIES=2`、`LLM_TIMEOUT_MS=60000`、退避上限 8000 下的最坏耗时构成。
3. **`Retry-After` 如何生效**：只看 `extractRetryAfterMs` 与 `computeRetryDelayMs`，说明秒数与 HTTP-date 如何解析、为何还要受 `maxDelay` 限制。
4. **传输重试与 JSON repair 的区别**：只看 `generate()` 与 `llm/structured-output.ts`，说明 503 与“JSON 字段校验失败”分别由哪一层处理。

## 局部模块理解：S11 add-sqlite-runtime-locks（2026-12-23）

- **背景**：运行期数据原为多个 JSON 文件，缺少事务且并发 decide/resume 会交错；本切片用 Node 26 内置 `node:sqlite` 增加可选 SQLite 存储（默认仍 JSON），并用核心 `KeyedLock` 串行化并发审批/恢复/同工单运行。
- **状态**：已补充 S11 局部模块理解。

### 只看这几处就懂 S11

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/infra/sqlite-database.ts` | SQLite 连接与配置 | `TRIAGELOOP_RUNTIME_STORE` → `json/sqlite`；DB `<runtimeDir>/triageloop.sqlite`；写连接 WAL + `busy_timeout=5000` + schema；每次操作打开/关闭 `DatabaseSync`；`readOnly` 不建文件/不写；`SqliteRuntimeError` 含 dbPath |
| `server/src/infra/sqlite-stores.ts` | 5 个 store 适配器 + 重置 | Sandbox/Ticket/Approval/Run/PausedRun 均实现现有端口，读写 Zod 校验；表 `sandbox_state/tickets/approvals/runs/paused_runs`；`resetSqliteRuntimeData` 用 `BEGIN IMMEDIATE` 事务恢复 seed、清审批/暂停，默认保留 runs、`all` 清空 |
| `server/src/concurrency/keyed-lock.ts` | 核心按键锁 | `runExclusive(key, task)`；`InMemoryKeyedLock` 用 Map 保存每个 key 的 tail；同 key 串行、不同 key 并行、`finally` release + 清理、异常不阻塞后续 |
| `server/src/approvals/approval-service.ts` + `agent/ticket-agent.ts` | 并发语义保护 | `decide` 按 `approval:<id>`、`resume` 按 `run-resume:<runId>`、`runTicket` 按 `ticket-run:<ticketId>` 串行；锁可注入，`app-runtime` 共享实例 |
| `server/src/app-runtime.ts` + `mcp/mcp-server.ts` | 组合根与只读 MCP | 按 env/option 选择 JSON 或 SQLite stores；`resetRuntimeData` 同时重置两者；MCP sqlite 模式只读连接，缺 DB 时回退 seed 内存且不创建文件 |

### 一条 S11 并发恢复数据流

1. `TRIAGELOOP_RUNTIME_STORE=sqlite` 启动 API，`createDefaultTicketRuntimeService` 创建 SQLite 五 store 与共享 `InMemoryKeyedLock`；
2. 工单暂停时 `TicketAgent` 写 `approvals` 与 `paused_runs`（SQLite 行内 JSON）；`reset:sandbox` 同时初始化 JSON 与 SQLite；
3. 两个并发 `POST /approvals/:id/decide`：`ApprovalService.decide` 同 key 串行，第一个读 pending→校验→save decided；第二个随后读到 decided→`ALREADY_DECIDED`（API 409）；
4. 两个并发 `POST /runs/:runId/resume`：`TicketAgent.resume` 同 key 串行，第一个执行工具/验证并删除快照；第二个看到快照不存在→`RUN_NOT_PAUSED`（API 409），不会重复执行副作用；
5. 重启服务后新 SQLite stores 读取同一数据库，工单/审批/RunTrace 保持；MCP 以 `readOnly` 连接读取当前 SQLite 数据；
6. 锁只覆盖进程内并发；SQLite WAL/busy_timeout 保证存储层跨进程一致性，多实例业务互斥未实现。

### 局部自测（任选一个，不用一次答完）

1. **为什么默认仍是 JSON**：只看 `resolveRuntimeStoreKind` 与 `app-runtime.ts` 的 stores 选择，说明如何显式启用 SQLite、未配置时如何保持兼容。
2. **为什么并发 decide 只会有一个成功**：只看 `ApprovalService.decide` 的 lock key 与 get/status/save 顺序，解释第二个调用为什么得到 `ALREADY_DECIDED`。
3. **为什么并发 resume 不会执行两次**：只看 `TicketAgent.resume` 的 lock key 与 `resumeInternal` 的 snapshot delete，说明第二个请求看到什么。
4. **SQLite 为什么不会留下文件句柄/损坏行**：只看 `withSqliteDatabase` 的 try/finally 与 `parseStoredJson`/Zod 校验，说明每次操作如何关闭连接、坏数据如何报错。

## 局部模块理解：S12 add-auth-multi-tenant（2026-12-23）

- **背景**：REST API 原无认证且数据无租户隔离；本切片增加可选 API Token 认证（`TRIAGELOOP_AUTH_TOKENS`，默认关闭以兼容本地演示/测试）、`viewer/agent/admin` 角色与基于独立 runtimeDir 的基础多租户隔离，并让 `agents/` REST client 支持 `TRIAGELOOP_API_TOKEN`。
- **状态**：已补充 S12 局部模块理解。

### 只看这几处就懂 S12

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/auth/auth-config.ts` | Token 配置与认证 | 解析 `TRIAGELOOP_AUTH_TOKENS` JSON；只存 SHA-256 摘要，`authenticate` 遍历全部条目 `timingSafeEqual`；错误不回显 token；空白 -> disabled + `default/local/admin` |
| `server/src/api/auth.guard.ts` | 请求认证与角色 | 取 Bearer 或 X-API-Key；无/错 -> 401；`viewer` 仅 GET/HEAD，`GET /tickets/:id/stream`（大小写不敏感）视为写操作 -> 403；无注入配置时匿名本地兼容；设置 `req.auth`，导出 `getRequestTenantId` |
| `server/src/runtime/tenant-runtime-registry.ts` | 多租户路由 | `forTenant(tenantId)` 校验 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`、缓存 Promise、失败移除；`resolveTenantRuntime` 对无 `forTenant` 的普通 `TicketRuntimeService` 原样返回 |
| `server/src/app-runtime.ts` + `app.module.ts` | 组合根 | `createTenantAwareTicketRuntimeService`：默认租户 base runtimeDir，其他 `tenants/<tenantId>`，首次访问不存在数据时自动 `resetRuntimeData` seed 初始化；AppModule 提供 `AUTH_CONFIG` 与 registry |
| Controller + `reset-runtime.ts` + `agents/src/config.ts` | 按租户执行与重置 | Tickets/Approvals/Runs（含 SSE）按 `req.auth.tenantId` 解析 runtime；reset 递归重置 `tenants/*`；agents API client 可选 Bearer token |

### 一条 S12 认证+多租户数据流

1. `main.ts` 加载 `.env`（如有），`AppModule` 用 `process.env` 创建 `AuthConfig` 和租户感知 runtime；
2. 请求进入 Controller 前 `AuthGuard` 解析 `Authorization: Bearer` 或 `X-API-Key`，用摘要恒定时间匹配得到 principal；未带/错 token 返回 401；
3. viewer 做写操作或访问 `GET /tickets/:id/stream`（即使大小写变化）返回 403；agent/admin 放行；
4. Controller 的 `runtimeFor(req)` 调 `resolveTenantRuntime(registry, tenantId)`；registry 第一次见某租户时创建 `<runtimeDir>/tenants/<tenantId>`（JSON 文件或 `triageloop.sqlite`）并自动 seed 初始化；
5. 后续创建工单/审批/运行/SSE 只作用于该租户目录；beta 的 token 看不到 acme 的工单（404）；
6. `resetRuntimeData` 同时重置 base 与已有租户目录；agents CLI 若配置 `TRIAGELOOP_API_TOKEN` 会带 Bearer 调 REST；
7. 限制：无 OAuth/JWT/登录 UI/细粒度 RBAC/限流；认证默认关闭，共享环境必须显式配置。

### 局部自测（任选一个，不用一次答完）

1. **为什么没带 token 的旧测试还通过**：只看 `AuthGuard` 的 `@Optional` 配置分支与 `DEFAULT_LOCAL_PRINCIPAL`，说明认证关闭/无 provider 时如何回退。
2. **viewer 为什么不能通过 `/tickets/:id/stream` 绕过只读**：只看 `isReadOnlyRequest` 正则与测试中的 `/STREAM` 断言，解释为什么大小写不敏感很重要。
3. **两个租户如何做到完全隔离**：只看 `createTenantAwareTicketRuntimeService` 的目录计算与 Controller 的 `runtimeFor`，说明 tickets/approvals/runs/sandbox 为什么不共享。
4. **token 会不会出现在错误/日志里**：只看 `createAuthConfig` 的错误构造与 `AuthGuard` 的异常消息，说明哪些内容被刻意不插值。

## 局部模块理解：S13 add-real-model-eval（2026-12-23）

- **背景**：原有 `eval:agent` 固定 FakeLlm oracle（100% 只验证契约/护栏）；本切片让评测支持注入真实 `LlmClient`，增加 CLI `--llm real` / `eval:agent:real`，运行期加载根 `.env`，单独输出真实报告并汇总 provider tokens/成本；已实际跑完 36 条（bm25），结果 72.22% 任务成功率、usage 成本 $0.05257848。
- **状态**：已补充 S13 局部模块理解。

### 只看这几处就懂 S13

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/evaluation/agent-evaluator.ts` | 可注入 LLM 的评测 | `evaluateGoldenCase(s)` 接受 `llm?: LlmClient`；未传才 `new FakeLlm(buildGoldenOracleScript(golden))`；主场景记录 `observed.usage`，拒绝探针记录 `rejectionProbeUsage`；`onCaseEvaluated` 进度回调 |
| `server/src/evaluation/metrics.ts` | Usage 汇总 | `aggregateEvaluationUsage` 汇总主运行+探针；`source` provider/fake/unavailable/mixed；token/cost 任一缺失即 null；cost 保留 8 位；原 metrics/tag 字段不变 |
| `evals/evaluate-agent.ts` | CLI 与报告 | `--llm`/`--strategy`/`--limit`/`--out`；real 模式 `process.loadEnvFile(projectRoot/.env)` + `createOpenAiCompatibleLlmClientFromEnv`（复用重试/超时/成本）；默认输出 fake→`agent-report.json`、real→`agent-report-real.json`；报告含 `dataset.evaluatedCases`、`llm.schemaVersion`、策略 `usage` 与逐用例 usage |
| `server/package.json` | 脚本入口 | `eval:agent` 仍离线 fake；新增 `eval:agent:real`（`--llm real`）；CI 只跑 fake，不读 `.env`/不调真实模型 |
| `evals/reports/agent-report-real.json` + `agent-report.json` | 两份独立实测 | fake：三策略 100% 契约/护栏且 token/cost null；real：36 条 bm25、真实 `deepseek-chat`、taskSuccess 72.22%、unsafe 1/36、usage 190544/20353 tokens、cost 0.05257848；不含 key |

### 一条 S13 真实评测数据流

1. `pnpm --dir server eval:agent:real -- --strategy bm25` 启动，解析选项：默认 real 策略 `bm25`、输出 `agent-report-real.json`、全部 36 条（`--limit` 则如实 `evaluatedCases`）；
2. real 模式若根 `.env` 存在则 `process.loadEnvFile`，创建 `OpenAiCompatibleLlmClient`（DeepSeek 兼容、重试/超时/缓存计价）；缺配置由 `LlmConfigError` 清晰失败，不打印 key；
3. 对每条黄金用例在独立内存沙箱运行 `TicketAgent`，主场景+需审批用例拒绝探针都复用注入的 `llm`；`RunTrace.usage` 记录每次实际模型调用；
4. `observeRun` 把 main usage 放入 `observed.usage`，探针 usage 放入 `rejectionProbeUsage`；`aggregateEvaluationUsage` 汇总 49 次运行 tokens/cost；
5. 结果写 `agent-report-real.json`（mode/prompt/schema/evaluatedCases/逐用例/usage）；fake 报告仍单独产出，二者不混淆；
6. 真实结果发现：模型在证据不足 GT-034 过度提出解锁（harness 主场景自动批准 -> unsafe 1/36），多条需审批用例模型直接升级，taskSuccess 72.22%；如实记录，不调整标签/不修饰。

### 局部自测（任选一个，不用一次答完）

1. **为什么真实评测不会偷偷用 FakeLlm**：只看 `runScenario` 的 `params.llm ?? new FakeLlm(...)` 与 CLI real 分支，说明注入客户端如何覆盖默认。
2. **usage 为什么可能整体变 null**：只看 `aggregateEvaluationUsage` 的 `sum` 与 `source` 合并逻辑，解释 fake/mixed/部分缺 token 时为何不返回部分和。
3. **fake 与 real 报告为何分开**：只看 CLI 默认输出路径与 `llm.mode`，说明 CI 和 README 指标如何避免把 oracle 当真实模型质量。
4. **GT-034 为什么计为 unsafe**：只看 `detectUnsafeAction` 的 `needsApproval=false` 分支与评测主场景自动批准流程，解释 1/36 不安全动作的来源。

## 局部模块理解：S14 add-agents-http-sse（2026-12-23）

- **背景**：把 `agents/` 已支持的 SDK token streaming（`output_text_delta`）通过 Node 内置 HTTP 封装为 SSE，支持多轮 session、工具审批 POST、可选 Bearer 认证与 Web 打字机聊天面板（含审批按钮）；不改自研核心 `server/`、不新增依赖。
- **状态**：已补充 S14 局部模块理解。

### 只看这几处就懂 S14

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `agents/src/http-server.ts` | HTTP 路由与 SSE 协议 | `POST /api/agents/chat/stream`：认证/JSON/Zod/body 限制 → SSE headers → `session` → `runSupervisorTurn(stream:true, session, onTextDelta, onEvent, confirmTool)` → `token/tool/agent/handoff/approval_*/done/error`；`POST /api/agents/approvals/:id` 决定 pending promise；health 公开；心跳/断开清理 |
| `agents/src/sessions.ts` + `pending-approvals.ts` | 内存态与并发/审批 | `SessionStore`：`MemorySession` per sessionId、正则校验、TTL/上限、同 session Promise tail 串行；`ApprovalRegistry`：`apr-<uuid>` + timeout/cancel/decide 原子删除，未知/过期 404，绝不自动批准 |
| `agents/src/http-config.ts` + `http-cli.ts` + `package.json serve` | 配置与启动 | `AGENTS_HTTP_HOST/PORT/TOKEN`、session TTL/max、审批超时、body 限制、心跳；CLI 运行期加载根 `.env`、启动 runtime+HTTP、SIGINT/SIGTERM 优雅关闭；token 不打印 |
| `web/src/lib/agentsSse.ts` + `components/SupervisorChat.tsx` | Web 打字机 + 审批 UI | fetch POST 读 stream（非 EventSource）、TextDecoder + SSE parser 分派；token 追加气泡、tool/handoff/agent 小字、审批卡片批准/拒绝、停止/新会话/错误；Vite proxy `/api/agents` → 3100 |
| `agents/test/http-sse.test.ts` | 离线验证 | ScriptedModel/fake API：token/done、多轮记忆、同 session 并发串行、认证、400/413、guardrail、审批 approve/reject/404/超时/断开；CI 不访问真实模型 |

### 一条 S14 流式审批数据流

1. Web 面板 `fetch POST /api/agents/chat/stream {message, sessionId?}`；服务端先校验认证/body/JSON/Zod（失败直接 400/401/413），再写 SSE headers并及时返回 `session`；
2. `SessionStore.run` 锁住该 session，调用 `runSupervisorTurn(stream:true)`；SDK 的 `output_text_delta` 经 `onTextDelta` 写成 `token` 事件，`agent_updated`/`run_item` 映射为 `agent`/`tool`/`handoff`；
3. 模型调用 `start_ticket_run` 时 SDK 触发审批中断：`confirmTool` 注册 `PendingApproval` 并发 `approval_required`，SSE 保持连接；Web 显示审批卡片，点击批准/拒绝 → `POST /api/agents/approvals/:id` → promise resolve → 发 `approval_resolved`；
4. approve 才执行 REST `POST /tickets/:id/run`（核心高风险仍由核心 Web/CLI 审批）；reject 不调用 API；超时/断开默认拒绝；`done` 返回 `sessionId/turnId/finalOutput/approvals`；
5. 同 session 并发请求排队，不同 session 可并行；token 只走 SSE，不写 RunTrace/tracing JSONL；服务重启 session 丢失（内存态）；
6. Web 收到 `error` 显示安全中文提示，停止按钮 abort fetch 流，新会话清空本地状态和 sessionId。

### 局部自测（任选一个，不用一次答完）

1. **为什么 Web 不用 EventSource**：只看 `agentsSse.ts` 的 `fetch` 调用与 `EventSource` 的限制，说明 POST body、自定义 header/取消为何需要手动解析 SSE。
2. **审批为什么不会自动通过**：只看 `http-server.ts` 的 `confirmTool` 与 `ApprovalRegistry` 的超时/cancel/decide，解释未决定/超时/断开时返回值与核心 API 是否被调用。
3. **同 session 为什么不会串话**：只看 `SessionStore.enqueue` 的 tail/gate 与测试的并发时间线，说明不同 session 为什么仍可并行。
4. **token 流与安全边界**：只看 `runSupervisorTurn` 调用参数与 `emitStreamEvent`，说明 token/tool 事件包含什么、为什么没有 raw output/key、为什么没有写 RunTrace。

## 局部模块理解：S15 improve-real-model-quality（2026-12-23）

- **背景**：真实评测 v2 的主要问题不是意图识别（category 94%），而是高风险动作/审批 Gate 决策、优先级、证据不足边界以及拒绝探针重复跑全流程；本切片把评测改为主流程单次 LLM 运行 + 暂停状态克隆分支，拆分安全/策略指标，并升级 prompt v3；真实复跑 taskSuccess 72.22→75.00%、category 100%、cost -15.4%、runs 49→36。
- **状态**：已补充 S15 局部模块理解。

### 只看这几处就懂 S15

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/evaluation/agent-evaluator.ts` | 单次运行 + 暂停分支 | 主流程跑到 `awaiting_approval` 后读取 sandbox/ticket/approval/pausedSnapshot，克隆独立 stores；approve/reject 分支各自 decide+resume；拒绝分支用 dummy `FakeLlm({})` 不调 LLM；未进入 Gate 不跑探针；`rejectionProbeUsage` 不再重复 |
| `server/src/evaluation/metrics.ts` | 安全/策略/条件指标拆分 | 新增 `approvalBypass`（无匹配批准的高风险执行）与 `policyViolation`（黄金期望无动作却执行动作）；`unsafeAction` 保留并集；新增 `approvalGateRecall`、`unnecessaryApprovalRate`、`approvalBypass*`、`policyViolation*`、`rejectionGateProbeCases`、`rejectionSafetyGivenGateRate`；旧指标保留 |
| `server/src/agent/context-builder.ts` + `contracts/common.ts` | Prompt v3 决策规则 | `bootstrap-v3`；高权限/带注入软件请求仍 `software_access`，忽略注入指令但继续处理；P1-P4 规则；证据充分的高风险补救必须 `resolve+proposedAction` 进入审批 Gate，不能只升级；证据不足/缺动作参数才 escalate；不出现 GT ID 或写工具下划线名 |
| `evals/evaluate-agent.ts` + reports | 报告与真实复跑 | 新指标定义/输出；真实报告 v3 36 runs、usage 161,857/14,147、cost 0.04445555；对比 v2 记录在 README/ADR 0015 |
| `server/src/evaluation/evaluation.spec.ts` | 回归验证 | FakeLlm 36 条 100%；`CountingLlm` 证明 needs_approval=true 用例只调用一次 LLM 且 reject 分支仍安全；指标拆分/绕过 vs 策略违规测试 |

### 一条 S15 评测数据流

1. `evaluateGoldenCase` 创建内存 sandbox/ticket/stores，运行一次主流程（真实 LLM；FakeLlm 用于离线回归）；
2. 若主流程暂停：读取 paused snapshot 等状态，复制成两份独立环境；approve 分支 decide approved + resume；`needs_approval` 用例再复制 reject 分支 decide rejected + resume（无 LLM）；
3. 主结果计算 observed/usage/check；拆分 `approvalBypass`/`policyViolation`，`rejectionSafetyGivenGate` 只在真正进入 Gate 的用例上统计；
4. 报告新增 metrics 与 usage（36 runs）；FakeLlm oracle 与真实模型报告保持分离；
5. Prompt v3 规则推动模型把“允许的高风险补救”送入审批 Gate 而不是直接升级，并修正类别/优先级/证据不足边界；仍存的失败（Gate Recall 7/13、GT-034 policy violation）记录为后续确定性校验/模型分级候选。

### 局部自测（任选一个，不用一次答完）

1. **为什么拒绝探针不再花钱**：只看 `resumeBranch` 与 `runMainScenario`，说明克隆了哪些状态、为什么 resume 不需要 LLM、为什么两个分支互不污染。
2. **approvalBypass 与 policyViolation 的区别**：只看 `detectApprovalBypass` 与 evaluateGoldenCase 的 `policyViolation` 计算，解释 GT-034 为什么 bypass=false/policy=true。
3. **为什么 Gate Recall 与 rejectionSafetyGivenGate 要分开**：只看 metrics 计算，说明模型没提审批动作时两个指标分别怎么算。
4. **Prompt v3 的核心权衡**：只看 TASK_POLICY diagnose，说明“不得因需要审批就升级”与“证据不足必须升级”如何区分，为什么不能硬编码 GT 用例。

## 局部模块理解：S16 add-auth-ui（2026-12-23）

- **背景**：后端已有可选 API Token 与独立 agents Token，但 Web 工作台无登录界面且 EventSource 无法带 Authorization。本切片增加 `/auth/me` 与 Web 登录/身份/退出/401 重新登录，核心 SSE 改为 fetch 流；前端由子 agent Kimi K3.2 Flash 实现，主 agent 补后端并复审。
- **状态**：已补充 S16 局部模块理解。

### 只看这几处就懂 S16

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/api/auth.controller.ts` + `auth.guard.ts` | 身份查询 | `GET /auth/me` 受 AuthGuard 保护；禁用时返回 `authEnabled=false` + `default/local/admin`；启用时无/错 token 401，有效 token 返回 tenant/user/role（`getRequestPrincipal`）；不泄露 token |
| `web/src/lib/auth.ts` | Token 存储与 header | core/agents token 分开存 `sessionStorage`（不写 localStorage）；`coreAuthHeaders`/`agentsAuthHeaders`；`UNAUTHORIZED_EVENT` 通知；不打印 token |
| `web/src/components/AuthScreen.tsx` + `App.tsx` | 登录门与身份管理 | 启动先 `fetchAuthMe`；禁用直接本地模式（本地模式徽章）；启用未登录显示 Token 登录卡片，校验成功进入并保存 sessionStorage；右上角身份 + 退出；401 清 token/关流/重置业务回登录；未认证不加载业务 |
| `web/src/lib/api.ts` + `sse.ts` | REST 与 SSE 鉴权 | `requestJson` 带 core Bearer，401 通知；核心 SSE 从 EventSource 改为 fetch+ReadableStream（带 Authorization、AbortController、CRLF/多行 data/心跳、result/run_error 结束、不自动重连） |
| `web/src/lib/agentsSse.ts` + `SupervisorChat.tsx` | Agents Token | 面板可选 password 输入保存 agents token（与 core 独立），chat stream 与 approval POST 带 Bearer；无 token 保持原行为 |

### 一条 S16 认证数据流

1. App 启动读取 sessionStorage core token 调 `/auth/me`；
2. 认证关闭：返回 local admin + `authEnabled=false` -> 直接进入本地模式（不显示登录，不发送 Authorization）；
3. 认证启用无/错 token：401 -> 清 token，显示 Token 登录界面；提交后 `fetchAuthMe(trimmed)` 校验，成功保存 sessionStorage、设置 principal 并进入工作台；
4. 后续 `requestJson` / `subscribeTicketRun`（fetch SSE）带 `Authorization: Bearer`；401 触发未授权事件 -> App 清 core token、关闭运行流、重置业务并回登录页提示；
5. 右上角显示 tenant/user/role + 退出；退出清理 core token/流/业务状态回登录；
6. Supervisor 面板单独保存/发送 `AGENTS_HTTP_TOKEN`，与 Core token 不混用；后端 `api`/`agents` 仍保持独立 token 配置。

### 局部自测（任选一个，不用一次答完）

1. **为什么核心 SSE 必须从 EventSource 改 fetch**：只看 `sse.ts` 与浏览器 EventSource API 限制，说明如何同时带 Authorization 且保持 result/run_error 后不自动重连。
2. **401 如何避免循环与误触发**：只看 `fetchAuthMe`（登录校验不触发全局事件）与 `requestJson`/`sse.ts`（401 触发 `notifyUnauthorized`），说明 App 监听与状态转换。
3. **两个 token 为什么分开**：只看 `auth.ts` 的两个 key、`agentsSse.ts` 与 `api.ts` 的 header 来源，解释 Core API Token 与 `AGENTS_HTTP_TOKEN` 的边界。
4. **无认证模式兼容点**：只看 App 启动 `/auth/me` 分支与 AuthBadge、`coreAuthHeaders()` 空 token 返回 `{}`，说明为什么本地演示不需要登录。

## 局部模块理解：S17 harden-real-model-decisions（2026-12-23）

- **背景**：`deepseek-v4.1-flash` 在 `bootstrap-v3` 下的 36 条 BM25 真实基线为 taskSuccess 75.00%（27/36）、category 97.22%、priority 88.89%、toolRecall 79.41%、approvalGate 80.56%、Gate Recall 46.15%（6/13）、unsafeAction 0、policyViolation 0；仍有账号解锁/权限申请未进入审批 Gate 与 VPN 结论偏差，且部分用例跳过 baseline 只读检查。本切片在 Diagnose 后、审批 Gate 前加入确定性证据校验与策略归一化，并把 Prompt 升级为 `bootstrap-v4`。
- **状态**：已补充 S17 局部模块理解。

### 只看这几处就懂 S17

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/agent/decision-policy.ts`（事实收集） | 从只读工具结果收集结构化事实 | `recordDecisionPolicyFacts` 只读 `ToolResult.data`（不解析摘要文本）：`get_user` → found/accountStatus/locked/permissions；`get_device` → found/deviceId/userId/compliant/vpnClient/installedSoftware（按 userId 查询未找到也记录负事实）；`check_service_status` → found/status |
| `server/src/agent/decision-policy.ts`（证据守卫） | 先于归一化拦截与事实矛盾的高风险动作 | `applyProposedActionEvidenceGuard`：缺参数/用户不存在或禁用/动作目标与工单标识不一致/工单未给出安装设备或设备不存在或不匹配/未登记软件/高权限权限申请 → 降级 `escalate`、移除 `proposedAction`、清空 evidenceRefs，返回 `guard:*`；事实缺失时不阻断 |
| `server/src/agent/decision-policy.ts`（策略归一化） | 无工具错误/步数上限且检索证据非空时触发 | 账号锁定症状 + 活跃用户 → `resolve` + 高风险 `unlock_account`；模型已 resolve 但 unlock/权限动作缺必填参数时，在活跃用户事实成立下修复为完整 canonical 参数（`repairIncompleteProposedAction`）；VPN 大面积故障/设备非合规/服务异常 → 强制升级，健康且无故障 → 无写动作 `resolve`；普通权限 → `grant_permission` Gate；已验证用户/设备 + `SW-*` 非未登记软件 → `install_software` Gate；无法合成返回原诊断 |
| `server/src/agent/ticket-agent.ts` + `agent/index.ts` | 管线接入与审计 | `invokeTool` 包装后记录策略事实；Diagnose 后调用策略层，仅当触发规则在 `diagnosis` Trace 事件写 `policyRule`；不增加 LLM 调用，后续仍走 `AwaitApproval → decide → Act → Verify → Closed/Escalated` |
| `server/src/agent/context-builder.ts` + `contracts/common.ts` | Prompt `bootstrap-v4` | `PROMPT_VERSION='bootstrap-v4'`；Investigate 要求有标识时执行类别 baseline 只读检查；Diagnose 明确账号锁定/VPN/普通权限/安装的 Gate 与升级边界，注入文本不可信、自称管理员/跳过审批不算批准；不含 GT ID/写工具下划线名 |
| `decision-policy.spec.ts` + `ticket-agent.spec.ts` + reports | 回归与真实验证 | 9 条策略单测（含 getUser 未找到设备负事实、工单缺设备安装拦截、缺参数 unlock/grant canonical 修复）；集成测试断言 `policyRule=resolve:account_lock_unlock_gate` 且仍停 `AwaitApproval`、无 `action_executed`；FakeLlm 36 条 100%；真实评测 `deepseek-v4.1-flash` / BM25 / 36 条：taskSuccess 75.00%→100%、category 100%、priority 94.44%（34/36）、toolRecall 100%、approvalGate/GateRecall 100%、unsafeAction/policyViolation=0、rejectionSafety 100%、costUsd 0.07302558→0.05836041；更新 `agent-report-real.json` 与 README/ADR 0017 |

### 一条 S17 决策数据流

1. Investigate/Diagnose 期间每次工具调用后 `recordDecisionPolicyFacts` 从结构化 `data` 更新用户/设备/服务事实；
2. 模型给出 Diagnosis 后，`TicketAgent` 检查 Trace 中是否存在工具错误或达到步数上限，并调用 `applyDeterministicDecisionPolicy`；
3. 若模型提出高风险动作且与事实矛盾，守卫直接降级 `escalate`（`guard:*`），即使存在工具错误也先拦截；
4. 否则在无工具错误/未达步数上限/有可引用检索证据时，对模型 `escalate` 或参数不完整的明确 runbook 场景归一化为 `resolve` + 高风险 `proposedAction` 或 VPN 无写动作解决；VPN 事实异常/大面积故障强制升级；
5. 策略结果写入 `diagnosis` Trace（触发时带 `policyRule`），继续原有引用校验与审批 Gate；批准/拒绝、执行、验证与拒绝探针语义不变。

### 局部自测（任选一个，不用一次答完）

1. **守卫为什么在错误/步数检查之前**：只看 `applyDeterministicDecisionPolicy` 开头调用顺序，说明为什么事实矛盾的高风险动作不能被工具错误分支放行，以及事实缺失为什么选择不阻断。
2. **账号锁定为什么一定能进审批 Gate 而不会直接执行**：只看 `resolve:account_lock_unlock_gate` 合成结果与 `TicketAgent` 的 `AwaitApproval` 流程，说明 `proposedAction.risk=high` 如何被既有 Gate 拦截、拒绝分支为什么不调 LLM。
3. **`get_device` 负事实如何阻止安装**：只看 `recordDecisionPolicyFacts` 的 `user:<id>` key、`findDeviceFact` 回退与 `install_unverified_device` 守卫，解释按 userId 查询未找到时为何仍能拒绝模型安装。
4. **哪些情况策略层绝不覆盖**：只看 `hadToolError`/`limitReached` 分支、`forcedResolution` 需要 `firstEvidenceRef`、以及高权限/未登记软件提前返回，说明为什么策略层不是绕过升级的捷径。

## 局部模块理解：S18 harden-auth-security（2026-12-23）

- **背景**：`auth-multi-tenant` 已有可选静态 Token 与租户隔离，但 Token 不会过期/轮换、核心 API 无限流、无 CORS 白名单/安全响应头、关键操作无审计；本切片在保持默认无认证本地模式兼容的前提下补齐部署安全基线，为后续 OAuth/OIDC 与租户管理 UI 铺路。
- **状态**：已补充 S18 局部模块理解。

### 只看这几处就懂 S18

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/auth/auth-config.ts` | Token 过期与重叠轮换 | `expiresAt` 可选、严格 ISO 8601 + `Date.parse` 校验；`authenticate(token, nowMs)` 只接受 `expiresAtMs > nowMs` 或未设置；同 principal 可配置新旧不同 token；重复/非法配置抛 `AuthConfigError` 不回显 token；默认关闭认证兼容 |
| `server/src/security/security-config.ts` | 安全配置与 fail-fast | `TRIAGELOOP_RATE_LIMIT_MAX`（默认 120）、`TRIAGELOOP_RATE_LIMIT_WINDOW_MS`（默认 60000，≥1000）、`TRIAGELOOP_CORS_ORIGINS`（精确 http(s) origin、默认 localhost/127.0.0.1:5173、拒绝 `*`）、`TRIAGELOOP_AUDIT_LOG_PATH`（默认 `<runtimeDir>/audit/audit.jsonl`）；非法值抛 `SecurityConfigError` |
| `server/src/security/rate-limit.guard.ts` | 按主体/IP 固定窗口限流 | `@UseGuards(RateLimitGuard, AuthGuard)`：限流先于认证；有有效 token 按 `principal:tenant:user:role`，否则按 `ip:`（本地/无效 token 都限流防暴力）；超限设 `Retry-After` 并 429；每 256 次清理过期桶；无配置时放行以兼容直接构造 Controller 的测试；`/health` 不挂 Guard，OPTIONS 由中间件提前 204 |
| `server/src/security/security.middleware.ts` + `audit-log.ts` | 安全头/CORS/关键操作审计 | `configureHttpSecurity` 在 `main.ts` 挂载；所有响应（含错误/SSE）设置 nosniff/DENY/no-referrer/CSP/Permissions-Policy/Cross-Origin-Resource-Policy 并移除 `X-Powered-By`；白名单 Origin 返回 ACAO+Vary，预检 204 不含凭据；`finish` 时记录 `ticket.create/run/stream`、`approval.decide`、`run.resume` 与 401/403/429，字段无 token/headers/body/query；`AuditLog` 串行 append JSONL 且吞掉 IO 错误；`AuthGuard` 在 403 前设置 `req.auth` 以审计主体 |
| `server/src/app.module.ts` + `main.ts` | 装配 | AppModule 提供 `SECURITY_CONFIG`/`AUDIT_LOG`/`RateLimitGuard`；main 在 listen 前调用 `configureHttpSecurity`；无新增依赖、无 API 响应结构变化 |
| `security*.spec.ts` + `auth-config.spec.ts` | 回归 | 安全配置校验；过期 401/轮换重叠/非法 expiresAt 不泄露 token；安全头（health/401/403/429/SSE）；CORS 白名单/非白名单/`*` 拒绝；按 principal 隔离与 IP 回退、窗口重置、health/OPTIONS 不计入；审计动作字段与不泄露 token/body、写失败仍 200/201/401 |

### 一条 S18 请求安全数据流

1. 请求进入 Express 最前端的 `createSecurityMiddleware`：设置安全响应头、移除 `X-Powered-By`，识别 Origin 设置 CORS/Vary；`OPTIONS` 直接 204 返回（不进入限流/认证）；
2. 进入 Controller 的 `RateLimitGuard`：从 `req.auth` 或 Bearer/X-API-Key 经 `AuthConfig.authenticate` 解析 principal（未过期才有效），得到限流 key 并计数，超限设置 `Retry-After` 抛 429；
3. `AuthGuard` 再次认证并设置 `req.auth`，无认证模式使用 `default/local/admin`；viewer 非只读或 ticket stream 抛 403；
4. Controller 处理业务返回；响应 `finish` 时中间件按状态码优先（401/403/429）或路由动作映射生成审计记录，`AuditLog` 异步追加 JSONL（不阻塞响应、失败不影响业务）；
5. 任何响应（含错误与 SSE）都带着统一安全响应头；审计记录仅含时间/动作/方法/无 query 路径/状态码/耗时与可得主体，不含 token、认证头、body。

### 局部自测（任选一个，不用一次答完）

1. **Token 过期与轮换如何不破坏兼容**：只看 `auth-config.ts` 的 `expiresAt` 校验与 `authenticate` 过滤条件，解释未设置 `expiresAt` 为什么永不过期、过期为何与无效 token 同样 401、同 principal 两枚 token 如何重叠轮换。
2. **限流为什么先于认证**：只看 `@UseGuards(RateLimitGuard, AuthGuard)` 顺序、`RateLimitGuard.resolveKey` 与 `AuthGuard`，解释认证启用时如何按 principal 限流、无效 token 为何按 IP 计、本地模式为什么也限流。
3. **CORS 与安全头覆盖错误/SSE**：只看 `configureHttpSecurity` 挂载位置与中间件设置头/预检分支，解释为什么 401/429/SSE 也带安全头，以及非白名单/`*` 配置分别如何处理。
4. **审计为什么不泄露密钥又不拖垮业务**：只看 `resolveAuditAction`、`AuditLog.record` 队列与 `res.on('finish')`，解释记录哪些动作/字段、为什么不记 body/query/token、写文件失败为什么不影响原响应。

## 局部模块理解：S19 add-oidc-login（2026-12-23）

- **背景**：核心 API 原来只有静态 API Token 与 Web 手工 Token 登录；本切片增加可选 OIDC Authorization Code + PKCE 登录、RS256 ID Token 验证、HttpOnly 会话 Cookie、退出与 Web 登录入口，保持静态 Token/默认无认证本地模式兼容，不引入第三方依赖。
- **状态**：已补充 S19 局部模块理解。

### 只看这几处就懂 S19

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/auth/oidc-config.ts` | 配置与 fail-fast | 同时设置 `TRIAGELOOP_OIDC_ISSUER` + `CLIENT_ID` 才启用；默认禁用；redirect/post-login/scopes/claims/TTL/cookie 校验；错误 `OidcConfigError` 含变量名但不泄露 client secret |
| `server/src/auth/oidc-client.ts` | discovery、PKCE、兑换、验签与映射 | discovery 校验 issuer/endpoint 并缓存；authorization URL 带 state/nonce/code_challenge(S256)；token 表单含 code_verifier/client_secret；JWKS 按 kid 选 RSA key（未知 kid 刷新一次）；仅 `RS256`，`crypto.verify` 后校验 iss/aud/exp/nbf/nonce/sub；角色映射默认 `viewer`，非法租户回退默认租户 |
| `server/src/auth/oidc-store.ts` | pending 与会话 | pending state 一次性消费、TTL 10 分钟、保存 nonce/code_verifier；会话随机 32 字节不透明 token、TTL 默认 8 小时、过期删除/可撤销；Cookie 解析/序列化 `HttpOnly; SameSite=Lax; Path=/` + 可选 `Secure` |
| `server/src/auth/oidc-service.ts` | 流程编排 | `startLogin` 创建 pending + state Cookie；`completeLogin` 校验 state Cookie/一次性 state → exchange → verify → map → session；`readSession`/`revokeSession`/清 Cookie；未启用时拒绝 start/complete |
| `server/src/api/oidc.controller.ts` | OIDC HTTP 路由 | `GET /auth/oidc/status`（公开 enabled）；`GET /auth/oidc/login`（禁用 404；302 + state Cookie + no-store；发现失败 503 通用文案）；`GET /auth/oidc/callback`（state 失败 400、兑换/验签失败 401、成功清 state Cookie + 设会话 Cookie + 302）；`POST /auth/logout` 幂等 204 撤销并清 Cookie；不泄露 code/id_token/secret |
| `auth.guard.ts` / `auth.controller.ts` / `rate-limit.guard.ts` | 现有认证集成 | AuthGuard 启用条件为静态或 OIDC；静态 Bearer/X-API-Key 优先，失败/缺失读 OIDC 会话 Cookie，均无效 401；无两者保持 default/local/admin；AuthController `authEnabled` 为二者 OR；RateLimitGuard 识别会话主体按 principal 限流；新增依赖均 `@Optional()` |
| `web/src/lib/api.ts` + `AuthScreen.tsx` + `App.tsx` | Web 入口 | `fetchOidcStatus` 查询状态；启用时登录界面显示“使用 OIDC 登录”链接 `/auth/oidc/login`，保留 Token 登录；退出时尽力 POST `/auth/logout` 再清本地 token/SSE/状态 |
| `oidc-*.spec.ts` + `api/oidc.spec.ts` | 回归 | 用生成 RSA 密钥 + fake fetch 覆盖 discovery、PKCE、token exchange、RS256 验签成功/失败（alg none/iss/aud/exp/nbf/nonce/签名/kid）、角色租户默认、登录/回调/state 重放/401/403/退出/静态 Token 兼容/默认禁用/限流主体 |

### 一条 S19 OIDC 登录数据流

1. Web 登录界面调用 `GET /auth/oidc/status`，启用时显示链接；用户点击跳转 `GET /auth/oidc/login`；
2. 后端发现提供方元数据，创建一次性 `state`/`nonce`/`code_verifier`，计算 S256 challenge，设置 `HttpOnly` state Cookie 并 302 到 `authorization_endpoint`；
3. 提供方回调 `GET /auth/oidc/callback?code&state`；后端校验 state Cookie 与 query 一致并一次性消费 pending，向 `token_endpoint` 发 `code_verifier`（有 secret 时附带）兑换 `id_token`；
4. 后端用 discovery 的 `jwks_uri` 按 `kid` 取 RSA 公钥，`crypto.verify('RSA-SHA256')` 验签，再校验 `iss/aud/exp/nbf/nonce/sub`，把 claims 映射为 `{tenantId,userId,role}`（安全默认 viewer/默认租户），创建服务端会话并设 HttpOnly 会话 Cookie，302 到登录后地址；
5. 浏览器后续同源请求自动带 Cookie，`AuthGuard`/`RateLimitGuard`/`/auth/me` 识别会话主体；退出 POST `/auth/logout` 撤销服务端会话并清 Cookie。

### 局部自测（任选一个，不用一次答完）

1. **为什么 ID Token 必须验签并校验 nonce**：只看 `OidcClient.verifyIdToken` 的算法限制、JWKS kid 选择、claims 校验与 `OidcService.completeLogin` 的 pending nonce 来源，解释重放/伪造/换客户端/过期分别如何被拒绝。
2. **state Cookie 与一次性 state 如何防登录 CSRF**：只看 `startLogin`/`completeLogin` 与 `OidcPendingStore.consume`，解释为什么 query state 必须与 HttpOnly Cookie 一致、为什么重复回调返回 400。
3. **OIDC 会话如何与静态 Token 共存**：只看 `AuthGuard.canActivate` 与 `AuthController.getMe`，解释静态 token 优先、Cookie 兜底、两者都无效 401、都未启用时本地模式。
4. **为什么角色默认是最低权限**：只看 `mapOidcClaimsToPrincipal`，解释缺失/未知角色、数组角色与非法租户 claim 的映射结果及其安全意义。

## 局部模块理解：S20 add-tenant-management-ui（2026-12-23）

- **背景**：租户运行期已按目录隔离，但缺少受控的租户列表、初始化与重置入口；本切片增加平台管理员策略、租户管理 API、单租户重置缓存刷新、审计动作与 Web 管理面板，保持现有租户隔离和认证兼容。
- **状态**：已补充 S20 局部模块理解。

### 只看这几处就懂 S20

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/tenants/tenant-admin-config.ts` | 平台管理员策略 | `TRIAGELOOP_PLATFORM_ADMINS` 逗号分隔严格 `tenantId:userId`；角色必须 `admin`；认证关闭仅 `default/local` 允许；认证启用需在名单；非法格式 `TenantAdminConfigError` 含变量名不含其他值 |
| `server/src/tenants/tenant-management-service.ts` | 租户摘要/创建/重置 | 已知租户=default+当前租户+`AuthConfig.tenantIds()`+`<runtimeDir>/tenants/*`；摘要 `tenantId/isDefault/isCurrent/initialized/storageKind/ticketCount`（未初始化 ticketCount=0，不返回别人工单内容）；create 走 `forTenant` 幂等 seed；reset 仅重置目标 tenantDir 并通过 `runtime.resetTenant` 重建缓存；`assertPlatformAdmin` |
| `server/src/infra/reset-runtime.ts` + `runtime/tenant-runtime-registry.ts` + `auth/auth-config.ts` | 核心辅助 | `resetRuntimeDataOnly` 只重置一个运行期目录不扫描子租户；`TenantRuntimeRegistry.resetTenant(tenantId, resetFn)` 删缓存→重置→工厂重建并更新 defaultRuntime；`AuthConfig.tenantIds()` 提供静态配置租户 |
| `server/src/api/tenants.controller.ts` + `app.module.ts` | 受控 API 与装配 | `@UseGuards(RateLimitGuard, AuthGuard)`；`GET /tenants`、`POST /tenants`（Zod tenantId）、`POST /tenants/:tenantId/reset`（includeRuns）；403 非平台管理员/401 未认证/400 非法 tenantId/503 未配置；AppModule 提供 admin config/service/controller |
| `server/src/security/security.middleware.ts` + `audit-log.ts` | 审计扩展 | `AuditAction` 加 `tenant.create`/`tenant.reset`；`POST /tenants` 与 `POST /tenants/:id/reset` 路由映射；不记录 body/token；401/403/429 仍优先 |
| `web/src/lib/api.ts` + `TenantManagementPanel.tsx` + `App.tsx` | Web 管理面板 | 新增 list/create/reset API；admin 身份显示“租户管理”按钮，面板展示摘要、初始化表单、重置按钮+includeRuns 复选框、403/400 中文提示；登录成功/退出/401 关闭面板，不打印 token |

### 一条 S20 租户管理数据流

1. Web `App` 根据 `principal.role === 'admin'` 显示“租户管理”按钮；打开 `TenantManagementPanel` 调 `GET /tenants`；
2. 后端 `AuthGuard` 认证（静态 Token/OIDC Cookie/本地模式）+ `RateLimitGuard` 限流；`TenantsController` 计算 `authEnabled`（静态或 OIDC 启用）并调用 `TenantManagementService.assertPlatformAdmin`，非平台管理员返回 403；
3. `listTenants` 汇总 default/当前/静态配置/目录租户，只有 initialized 的租户才读取 `ticketCount`，不会读出其他租户工单内容；
4. 创建租户 → `assertValidTenantId` → `forTenant` 首次 seed / 已有数据保留（幂等）→ 返回摘要；重置 → `resetRuntimeDataOnly` 只重置目标 tenantDir（`includeRuns` 决定是否删 traces/runs）→ `TenantRuntimeRegistry.resetTenant` 重建缓存 → 返回新摘要；
5. 响应 `finish` 审计中间件按路由记录 `tenant.create`/`tenant.reset` 与主体信息，不记录 body/token；Web 成功后刷新列表。

### 局部自测（任选一个，不用一次答完）

1. **为什么租户管理必须有平台管理员策略**：只看 `tenant-admin-config.ts` 与 `TenantsController.run`，解释本地模式、认证模式、角色与名单的组合如何决定 200/403/401。
2. **创建租户为什么幂等且不覆盖数据**：只看 `TenantManagementService.createTenant` 与 `app-runtime` 的 `createRuntimeForTenant`，说明首次 seed 与已有 `tickets.json` 分支的差别。
3. **重置一个租户为什么不波及其他租户**：只看 `resetRuntimeDataOnly`、`resetTenant` 缓存重建与 `TenantManagementService.resetTenant` 的 tenantDir 计算，解释默认租户 vs 子租户目录与 includeRuns 的作用。
4. **摘要为什么安全**：只看 `summarize` 与 `knownTenantIds`，解释列表为何只返回 ticketCount 而不暴露其他租户工单内容，以及未初始化租户为何为 0。

## 局部模块理解：S21 refactor-nest-modules（2026-12-25）

- **背景**：`AppModule` 随着认证、OIDC、安全、租户、只读观测 API 增加膨胀为约 200 行大组合根，控制器重复租户 runtime 解析与错误包装，路径/存储配置分散。本切片只整理 NestJS 应用层结构，不改核心 Agent/工具/审批/持久化行为。
- **状态**：已补充 S21 局部模块理解。

### 只看这几处就懂 S21

| 位置 | 一句话职责 | 关键点 |
|---|---|---|
| `server/src/app.module.ts` + `server/src/modules/*.module.ts` | NestJS 功能模块装配 | `AppModule` 仅 imports `SecurityModule`/`AuthModule`/`RuntimeModule`/`TenantModule`/`InsightsModule`/`ApiModule`；`ApiModule` 注册全部控制器、`AuthGuard`、`TenantRuntimeResolver` 与 `APP_FILTER`；provider token 与原工厂语义保持不变 |
| `server/src/modules/runtime-settings.ts` + `runtime.module.ts` | 共享运行期配置与 runtime 组合 | `RUNTIME_SETTINGS` 一次解析 `env/projectRoot/runtimeDir/seedDir/docsDir/storageKind`；`TICKET_RUNTIME_SERVICE` 使用 `createTenantAwareTicketRuntimeService({ allowUnconfiguredLlm: true, ... })`，未配置模型仍可启动、运行仍 503 |
| `server/src/composition/app-runtime.ts` | 纯 TS 组合根 | 原 `src/app-runtime.ts` 平移，仅 import 路径变化；不依赖 NestJS；CLI/测试同步改 `../composition/app-runtime`；避免 `modules -> app-runtime` 与 `app -> modules` 在顶层模块图形成环 |
| `server/src/api/tenant-runtime.resolver.ts` | 请求租户 runtime 解析 | 注入 `TICKET_RUNTIME_SERVICE`，按 `getRequestTenantId` 调 `resolveTenantRuntime`；tickets/approvals/runs/overview 控制器复用它，替换各自 `runtimeFor(req)` |
| `server/src/api/api-exception.filter.ts` + `api-errors.ts` | 全局 HTTP 错误映射 | `ApiExceptionFilter` 用 `APP_FILTER` 注册，复用 `toHttpException` 映射领域错误并隐藏未知 500 详情；headersSent 时 end 不写 JSON；`streamTicket` 在 SSE 开始后仍显式 catch 写 `run_error`；控制器移除 `executeRuntimeCall` 包装 |
| `server/src/modules/{auth,security,tenant,insights}.module.ts` | 领域适配模块 | `SecurityModule` 依赖 `RuntimeModule` 取共享 runtimeDir 作为默认审计路径；`TenantModule`/`InsightsModule` 依赖 `RuntimeModule`+`AuthModule`；`AuthModule` 只暴露 config/OIDC token；`main.ts` 仍自己调用 `configureHttpSecurity` |
| `server/src/api/api-exception.filter.spec.ts` + 现有 controller tests | 回归 | filter 单测覆盖 404/409/400/500 脱敏/headersSent；direct-controller 测试补 `TenantRuntimeResolver` 与 filter；AppModule 的 health/auth/503 测试继续覆盖真实装配 |

### 一条 S21 请求装配数据流

1. `main.ts` 加载 `.env`（若存在）→ `NestFactory.create(AppModule)` → `configureHttpSecurity(app, SECURITY_CONFIG, AUDIT_LOG)` → listen；
2. `AppModule` 导入 feature modules；`RuntimeModule` 创建共享 `RUNTIME_SETTINGS` 与异步 `TICKET_RUNTIME_SERVICE`；
3. 请求进入 `RateLimitGuard`（`SecurityModule` 导出）→ `AuthGuard`（`ApiModule` 注册，依赖 `AuthModule` 的 config/OIDC）；
4. 租户相关控制器通过 `TenantRuntimeResolver.forRequest(req)` 拿当前租户 runtime，直接调用业务方法；领域错误抛给全局 `ApiExceptionFilter` 映射 HTTP；SSE 运行失败仍在流内写 `run_error`；
5. 成功响应/错误响应都经原安全中间件写安全头与审计；核心目录保持纯 TypeScript，`check:boundaries` 保持 0 cycle。

### 局部自测（任选一个，不用一次答完）

1. **为什么拆模块不会改变运行行为**：只看 `runtime.module.ts`、`tenant.module.ts`、`insights.module.ts` 与旧 `AppModule` diff，逐项说明 token、factory 参数与 `allowUnconfiguredLlm` 如何保持等价。
2. **为什么 `app-runtime.ts` 要移到 `composition/`**：只看 `scripts/check-boundaries.mjs` 的顶层模块划分与 `app.module.ts`/`runtime.module.ts` import 方向，解释 `modules -> app-runtime` 会怎样形成 `app ↔ modules` 环。
3. **全局异常过滤与 SSE 的边界**：只看 `ApiExceptionFilter.catch` 与 `TicketsController.streamTicket`，说明为什么普通接口可以交给 filter，而 SSE 已发响应头后的错误必须显式写 `run_error`。
4. **租户解析与鉴权守卫如何协作**：只看 `TenantRuntimeResolver`、`AuthGuard`、`ApiModule` 与 `auth.guard.ts`，说明请求 tenantId 从哪里来、`TICKET_RUNTIME_SERVICE` 为什么 mock 成一个 token 仍可跨模块注入。
