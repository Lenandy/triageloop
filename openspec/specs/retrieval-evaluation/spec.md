# retrieval-evaluation Specification

## Purpose

在黄金工单集上离线评测多种检索策略的 Recall@5 与 MRR，输出包含数据集哈希、样本数量、策略与模型标识的真实可复现 JSON 报告，为检索改进与消融实验提供统一基线。

## Requirements

### Requirement: 黄金集检索评测报告

系统 SHALL 提供离线检索评测脚本，读取黄金工单的 `relevant_doc_ids` 标签，对词面基线、BM25 与混合检索策略计算 Recall@5 与 MRR，并向 `evals/reports/` 写出 JSON 报告。报告 MUST 记录数据集文件 SHA-256、用例总数、可评用例数、跳过用例数、`topK=5`、策略名、模型/向量实现标识与实际计算结果；MUST NOT 写入未实测数字、密钥或本地绝对路径。`relevant_doc_ids` 为空的用例 MUST 跳过并计入 `skippedCases`，不得计入指标分母。

#### Scenario: 输出多策略真实指标

- **WHEN** 在仓库黄金集上运行评测脚本（提供本地 GGUF 模型路径）
- **THEN** 报告包含 lexical、bm25、hybrid-deterministic 与 hybrid-gguf 策略的 Recall@5 和 MRR，所有指标均在 0 到 1 之间，且数据集 SHA-256 与当前 `evals/golden/cases.jsonl` 一致

#### Scenario: 无相关文档标签的用例被跳过

- **WHEN** 黄金集中存在 `relevant_doc_ids=[]` 的用例
- **THEN** 该用例计入 `skippedCases`，且不改变可评用例的 Recall@5 / MRR 计算结果

#### Scenario: 不提供本地模型路径时不伪造指标

- **WHEN** 未提供 GGUF 模型路径时运行评测脚本
- **THEN** 报告只包含无需本地模型的策略（lexical、bm25、hybrid-deterministic）并记录跳过 hybrid-gguf 的原因，不编造该策略的数字
