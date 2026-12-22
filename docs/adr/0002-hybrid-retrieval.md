# ADR 0002：本地 GGUF 嵌入与 BM25 混合检索

- **状态**：Accepted
- **日期**：2026-12-22
- **关联变更**：`add-rag-retrieval`（S2）

## 背景

`bootstrap-ticket-agent` 只提供了明确标注“非 BM25”的 `LexicalRetriever` 占位基线，没有检索质量指标。S2 需要 BM25 基线、混合检索以及可复现的 Recall@5 / MRR 评测。用户本机已有 `bge-small-zh-v1.5-f16.gguf`（45.7 MB，512 维），明确不安装 Ollama，并批准新增 `node-llama-cpp@^3.22.4` 在 Node 进程内直接加载本地 GGUF。

## 决策

1. **EmbeddingProvider 端口 + 适配器分离**
   - `rag/embedding.ts` 定义 `EmbeddingProvider { id, dimensions, embed(texts), dispose? }`；
   - `rag/deterministic-embedding.ts` 提供 FNV-1a 特征哈希的 512 维归一化 embedding，只用于单测/离线可重复性，不冒充语义模型；
   - `infra/llama-embedding-provider.ts` 懒加载 `node-llama-cpp`，从显式参数或 `EMBEDDING_MODEL_PATH` 读取 GGUF 路径，默认维度 512，可 `dispose()`；核心 `rag` 不直接依赖推理运行时，边界检查脚本新增 `node-llama-cpp` 禁令。
2. **BM25 基线**
   - `Bm25Retriever` 使用共享分词器（ASCII 词 + 中文二元组），`k1=1.5`、`b=0.75` 可配置；按 BM25 分数降序、`docId#chunkId` 字典序稳定排序并去重；保留 `LexicalRetriever` 作为对照。
3. **内存向量索引与混合融合**
   - `VectorIndex` 懒加载并缓存 chunk 向量，使用余弦相似度，支持 `topK` 与阈值（默认 0.45）；
   - `HybridRetriever` 用加权 RRF（`rrfK=60`，BM25 与向量各 0.5）融合，`candidateK=max(topK*4, 20)`，按 `docId#chunkId` 去重并把融合分数归一化到 0..1；无 BM25 命中且向量结果低于阈值时返回空数组。
4. **离线评测与真实报告**
   - `computeRetrievalMetrics` 按文档级 top-5 去重结果计算 hit-style Recall@5 与 MRR；`relevant_doc_ids=[]` 的用例计入 `skippedCases`，不进入分母；
   - `evals/evaluate-retrieval.ts` 读取黄金集，记录文件 SHA-256、总数、可评/跳过数、策略和模型标识，输出 `evals/reports/retrieval-report.json`；未提供 GGUF 路径时不生成 `hybrid-gguf` 指标并记录跳过原因。
   - 2026-12-22 本机首次真实运行（36 条中 31 条可评、5 条跳过，sha256 `c30424ec…`）：
     - lexical：Recall@5 `0.9677`，MRR `0.8118`
     - bm25：Recall@5 `1.0000`，MRR `0.9086`
     - hybrid-deterministic：Recall@5 `1.0000`，MRR `0.8925`
     - hybrid-gguf（`bge-small-zh-v1.5-f16.gguf`）：Recall@5 `1.0000`，MRR `0.7796`

## 后果

- 保留 BM25 与词面基线作为可对照实现；后续可调 RRF 权重、阈值或增加 rerank，并用同一评测脚本消融。
- 小黄金集以关键词型查询为主，首次结果中 hybrid-gguf 的 MRR 低于 BM25；这是实际观测结果，不修饰数字，后续切片再分析并优化。
- 本地 GGUF 运行在 CPU 回退模式下可用，但首次加载较慢，且 BGE GGUF 会输出 tokenizer 警告；评测只懒加载一次。真实模型路径通过参数/环境变量传入，不进入仓库和报告。
