# Design: add-rag-retrieval

## Context

`bootstrap-ticket-agent` 已交付确定性闭环与引用校验，但检索只有 `LexicalRetriever` 占位基线。用户本机有 `bge-small-zh-v1.5-f16.gguf`（约 45.7 MB，512 维），已确认不安装 Ollama，批准新增 `node-llama-cpp@^3.22.4` 在 Node 进程内直接加载本地 GGUF。需求见 `proposal.md` 与 `specs/`。

## Goals / Non-Goals

**Goals**：BM25 基线、本地 GGUF embedding 适配器、混合检索融合与阈值、可复现 Recall@5/MRR 报告；保持现有 `RetrievedEvidence`、引用校验、FSM 与工具契约不变。

**Non-Goals**：真实 LLM、rerank、外部 embedding API/密钥、重型向量库、SQLite、前端/SSE、全量评测 harness、修改审批/工具逻辑。

## Decisions

### 1. 模块、端口与依赖方向（写码前必答）

- **所属模块**：`rag`（core）新增 `tokenizer`、`Bm25Retriever`、`EmbeddingProvider` 端口、`DeterministicEmbeddingProvider`、`VectorIndex`、`HybridRetriever`、`retrieval-metrics`；`infra` 新增 `LlamaGgufEmbeddingProvider`（懒加载 `node-llama-cpp`）；`evals/evaluate-retrieval.ts` 作为独立 harness 调用 core/infra 与服务端类型。
- **端口与 schema**：新增 `EmbeddingProvider { id, dimensions, embed(texts): Promise<number[][]>, dispose? }`；`Retriever`、`RetrievedEvidence`、`RunTrace`、工具 schema 均不改，`schemaVersion` 仍为 1；评测报告使用独立 `schemaVersion: 1`。无需迁移。
- **依赖方向**：`rag` 不 import `node-llama-cpp`、NestJS 或 `infra`；`infra` 实现 `EmbeddingProvider` 并允许依赖已批准的 `node-llama-cpp`；`server` 仍不依赖 `evals/`。现有 `check:boundaries` 必须通过。
- **测试/评测**：单测使用确定性哈希 embedding，不依赖本地文件；真实 GGUF 仅通过评测 CLI / 手工冒烟使用，真实数字写入报告，不编造。新增短 ADR `docs/adr/0002-hybrid-retrieval.md`。

### 2. 检索实现

- **分词**：抽取 `rag/tokenizer.ts`，ASCII `[a-z0-9_]+` 小写词 + 中文二元组；`LexicalRetriever` 复用该分词，保留其导出兼容。
- **BM25**：`Bm25Retriever` 基于 `KnowledgeChunk[]` 预先统计词频、文档频率、文档长度；`k1=1.5`、`b=0.75` 可配置；IDF 用 `ln(1 + (N - df + 0.5)/(df + 0.5))`；按查询词频累加 BM25 分数，过滤 `score > 0` 及 `minScore`，按分数降序、 `docId#chunkId` 字典序稳定排序，去重后取 topK；默认 topK=5、minScore=0，chunk snippet 上限 400 字符。
- **确定性 embedding（测试/Fake）**：`DeterministicEmbeddingProvider` 用 FNV-1a 特征哈希把 token 映射到 512 维有符号桶并做 L2 归一化；`id = "deterministic-hash-v1"`，不宣称语义能力，仅用于单测与离线可重复性。
- **向量索引**：`VectorIndex` 构造时接收 chunks 与 `EmbeddingProvider`；首次查询懒加载并缓存 chunk 向量与查询嵌入；余弦相似度（先归一化），返回 `RetrievedEvidence`；支持 `topK`、`minScore`（默认向量阈值 0.45，可通过 Hybrid 配置；后续按真实评测校准）。空查询直接返回空。
- **混合检索**：`HybridRetriever` 接收 `bm25: Retriever`、`vectorIndex: VectorIndex`；BM25 取 `candidateK`（默认 `max(topK*4, 20)`），向量候选经 `minVectorScore=0.45` 过滤；按 `docId#chunkId` 合并；使用加权 RRF（`rrfK=60`，`bm25Weight=0.5`，`vectorWeight=0.5`）计算排序，归一化为 0..1 的 `score`；去重后取 topK。无 BM25 命中且无过阈值向量候选时返回 `[]`。

### 3. 本地 GGUF 适配器

- `LlamaGgufEmbeddingProvider` 在 `infra`，构造参数 `{ modelPath?: string, dimensions?: number }`，未传路径时读取 `EMBEDDING_MODEL_PATH`；仍为空则抛出明确错误。
- 通过动态 `import('node-llama-cpp')` 懒加载 `getLlama()`、`loadModel({modelPath})`、`createEmbeddingContext()`；缓存初始化 Promise 防止并发重复加载；`embed(texts)` 逐条调用 `getEmbeddingFor(text)` 并转为普通数组，校验向量维度等于 `dimensions`（默认 512）；提供 `dispose()` 释放 context/model/llama。
- 模型路径不写入仓库或报告；报告只记录 `modelId`（文件名或显式标识）。

### 4. 评测脚本与指标

- 纯函数 `computeRetrievalMetrics(cases: Array<{relevantDocIds, retrievedDocIds}>)`：
  - 跳过 `relevantDocIds.length === 0` 的用例，计入 `skippedCases`；
  - `Recall@5` = 至少命中 1 个相关文档 ID 的可评用例数 / 可评用例数；
  - `MRR` = 首个相关文档名次倒数（1-based，无命中为 0）的平均值；
  - 结果保留 4 位小数，不编造。
- `evals/evaluate-retrieval.ts`：
  - 读取 `evals/golden/cases.jsonl`，用 `GoldenCaseSchema` 校验；记录 SHA-256 与用例数；
  - 对每个可评用例，由 `input` + `labels.category/priority` 构造 `Ticket` / `TicketAssessment`，用 `buildRetrievalQuery` 生成查询；
  - 始终评测 `lexical`（`LexicalRetriever`）、`bm25`（`Bm25Retriever`）、`hybrid-deterministic`（确定性 embedding）；
  - 若提供 `--model-path` 或 `EMBEDDING_MODEL_PATH`，额外评测 `hybrid-gguf`（`LlamaGgufEmbeddingProvider`）并在结束后 `dispose`；否则不生成该策略指标，在报告中记录跳过原因；
  - 写出 `evals/reports/retrieval-report.json`（`schemaVersion: 1`、`generatedAt`、`dataset`、`topK: 5`、`strategies`、`notes`）。
- 运行命令：`pnpm --dir server eval:retrieval -- --model-path <本地 gguf 路径>`（或设置 `EMBEDDING_MODEL_PATH`）。`evals/` 可依赖 server 类型/infra，server 不依赖 evals。

## Risks / Trade-offs

- `node-llama-cpp` 需要原生二进制；本机 postinstall 提示未找到 GPU 预编译时回退 CPU/no GPU，但已验证可加载该 GGUF 并产出 512 维向量，只是首次加载较慢 → 懒加载并缓存，评测只加载一次，单测不加载真实模型。
- BGE GGUF 分词器可能输出 tokenizer 警告 → 只要嵌入维度与相似度正常即可用；真实评测数字以实际运行报告为准，并记录模型文件名。
- 向量阈值 0.45 是初始保守值，可能过滤/保留不当 → 作为可配置项，在 S2 真实评测报告后确认是否调整；单测用确定性 embedding 明确控制。
- 评测样本中 `relevant_doc_ids=[]` 的用例（范围外/无文档）被跳过，避免污染检索分母 → 报告显式给出 `evaluatedCases` / `skippedCases`。
- 现有 `LexicalRetriever` 保留不删，新增策略可对照；S2 不改 Agent 状态机，仅确保注入新 Retriever 时现有引用校验与上下文行为不变。

## Migration Plan

无数据迁移；`RetrievedEvidence` 不变，旧 Trace/报告仍兼容。新增环境变量 `EMBEDDING_MODEL_PATH` 仅用于本地真实模型评测/演示，`.env.example` 添加占位说明。

## Open Questions

无影响本 change 的未决问题；混合权重与阈值可在获得 S2 真实评测报告后作为后续调优项。
