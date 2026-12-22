# Tasks

## 1. 检索基础与 BM25

- [x] 1.1 抽取共享分词器 `rag/tokenizer.ts` 并保持 `LexicalRetriever` 兼容，补分词单测
- [x] 1.2 实现 `Bm25Retriever`（k1/b 可配置、topK/minScore/去重/确定性排序），补命中、参数与排序单测
- [x] 1.3 验证现有 `LexicalRetriever` 单测与 `pnpm test` 仍通过

## 2. Embedding 端口、向量索引与混合检索

- [x] 2.1 新增 `EmbeddingProvider` 端口与 `DeterministicEmbeddingProvider`（特征哈希、L2 归一化），补确定性/维度/相似度单测
- [x] 2.2 实现 `VectorIndex`（懒加载缓存、余弦相似度、topK/minScore、空查询），补单测
- [x] 2.3 实现 `HybridRetriever`（RRF 融合、去重、阈值过滤、空结果），补融合与阈值单测

## 3. 本地 GGUF 适配器

- [x] 3.1 实现 `infra/LlamaGgufEmbeddingProvider`（懒加载 `node-llama-cpp`、路径参数/`EMBEDDING_MODEL_PATH`、维度校验、dispose），补缺失路径错误单测与 `.env.example` 占位
- [x] 3.2 用本机 `bge-small-zh-v1.5-f16.gguf` 做真实冒烟（加载 + 512 维 + 相似度排序），记录实际结果；确认 `node-llama-cpp` build/pnpm 配置

## 4. 检索评测与真实报告

- [x] 4.1 实现 `computeRetrievalMetrics`（Recall@5、MRR、skippedCases）并补边界单测
- [x] 4.2 实现 `evals/evaluate-retrieval.ts` 与 `eval:retrieval` 脚本，输出 `evals/reports/retrieval-report.json`；分别验证带/不带 GGUF 路径行为
- [x] 4.3 在本机用真实 GGUF 模型运行评测，检查报告中的真实 Recall@5 / MRR、dataset SHA-256、策略与模型标识，不编造数字

## 5. 文档、质量门禁与归档

- [x] 5.1 写 `docs/adr/0002-hybrid-retrieval.md`，更新 README（状态、命令、真实检索指标/报告入口）与 `.env.example`
- [x] 5.2 跑 `typecheck`/`lint`/`test`/`validate:data`/`check:boundaries`/`build`/`test:e2e`/`openspec validate add-rag-retrieval --strict`
- [x] 5.3 执行 OCR delegation 审查，修复 Critical/High 与必要 Medium/Low，复跑门禁；把 S2 报告追加到 `docs/ocr-review-log.md`、S2 局部模块理解追加到 `docs/understanding-gates.md`
- [ ] 5.4 提交推送并归档 `add-rag-retrieval`，同步主规格（`evidence-gathering`、`retrieval-evaluation`），更新 `HANDOFF.md`
