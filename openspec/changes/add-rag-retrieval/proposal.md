# Proposal: add-rag-retrieval

## Why

当前主干闭环已经跑通，但检索仍是明确标注“非 BM25”的 `LexicalRetriever` 占位基线，黄金工单也尚未产出 Recall@5 / MRR 等检索指标。S2 需要补齐可对照的 BM25 与混合检索实现，并用本地 embedding 模型（`bge-small-zh-v1.5-f16.gguf`，512 维）在真实数据上评估，为后续真实 LLM、消融实验与求职展示提供可信检索基线。

## What Changes

- 抽取共享的确定性分词器（ASCII 词 + 中文二元组），保留现有 `LexicalRetriever` 作为对照基线。
- 新增 `Bm25Retriever`（可配置 `k1` / `b`，返回统一的 `RetrievedEvidence`）。
- 新增 `EmbeddingProvider` 端口、确定性哈希 embedding（测试用，无外部依赖）、本地 GGUF 适配器（经用户批准的 `node-llama-cpp`，懒加载、可释放、不读取密钥）。
- 新增本地内存向量索引 `VectorIndex` 与 `HybridRetriever`（BM25 + 向量 RRF 融合、按 `docId#chunkId` 去重、向量相似度阈值过滤）。
- 新增纯函数检索指标计算与 `evals/evaluate-retrieval.ts` 离线评测脚本，对 `LexicalRetriever`、`Bm25Retriever`、`HybridRetriever`（确定性 embedding / 本地 GGUF）计算 Recall@5 与 MRR，输出版本化 JSON 报告到 `evals/reports/`。
- 补充单测、集成测试、真实模型评测运行记录、ADR 0002 与 README / 工程记录文档。

**本 change 不做**：真实 LLM 调用、rerank 模型、外部 embedding API、重型向量数据库、新的 FSM 状态或工具、审批流程改造、前端/SSE、SQLite、评测全指标 harness。

## Capabilities

### New Capabilities

- `retrieval-evaluation`: 在黄金工单集上离线评测多个检索策略的 Recall@5 / MRR，并输出可复现、含元数据的真实报告。

### Modified Capabilities

- `evidence-gathering`: 在保留词面基线与现有引用契约的基础上，新增 BM25、本地 GGUF embedding 适配器与混合检索融合/阈值行为。

## Impact

- 新增 `server/src/rag/` 下分词器、BM25、embedding 端口与确定性实现、向量索引、混合检索、指标函数；`server/src/infra/` 下本地 GGUF adapter。
- 新增 `evals/evaluate-retrieval.ts`、`evals/reports/` 报告；更新 `server/package.json` 脚本与 `pnpm-workspace.yaml` / lockfile（新增 `node-llama-cpp@^3.22.4`，已获用户同意）。
- 不改 `RetrievedEvidence` / `RunTrace` / 工具 schema；`TicketAgent` 仍通过 `Retriever` 端口注入，无需改状态机。新增 `docs/adr/0002-hybrid-retrieval.md`。
- 不安装 Ollama、不读取真实密钥；本地模型路径通过参数或环境变量传入，不写入仓库。
