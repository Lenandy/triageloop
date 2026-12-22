# evidence-gathering Specification

## Purpose

在只读取证阶段为工单收集可追溯的内部知识和管理系统证据，确保结论引用真实来源、工具调用受控且不产生任何写副作用。

## Requirements

### Requirement: 知识检索带引用

系统 SHALL 根据工单查询检索内部 runbook、政策或历史工单，并为每条返回证据记录文档 ID、片段 ID、标题、片段文本与检索分数。诊断中引用的每个支持来源 MUST 存在于本轮检索结果中；证据不足时 MUST 升级人工，不得编造引用。

#### Scenario: 命中文档并带引用进入诊断

- **WHEN** 工单为“账号被锁了，工号 U1008”且沙箱中存在账号锁定处置 runbook
- **THEN** 检索结果返回该文档的 `docId`、`chunkId`、标题、片段与分数，诊断结论只引用本轮检索结果中的文档 ID

#### Scenario: 证据不足时升级人工

- **WHEN** 工单在沙箱文档中没有任何达到阈值的相关证据
- **THEN** 诊断标记证据不足并转入 `Escalated`，RunTrace 中不出现虚构的引用

### Requirement: 只读工具受控调查

在 `Investigate` 阶段，系统 SHALL 只向模型暴露并执行只读工具 `get_user`、`get_device`、`get_ticket_history`、`check_service_status`。每次调用 MUST 校验参数并记录工具名、参数、摘要结果与耗时；工具循环 MUST 受最大步数限制，达到上限后 MUST 停止调用并进入诊断或升级。

#### Scenario: 只读查询补充事实

- **WHEN** Agent 在调查账号锁定工单时调用 `get_user` 与 `get_device`
- **THEN** 两个工具返回沙箱中的结构化摘要，事实进入 Evidence Board 并标注来源工具，工单不发生写副作用

#### Scenario: 调查阶段拒绝写工具

- **WHEN** `Investigate` 阶段模型尝试调用 `unlock_account`
- **THEN** 调用被拒绝并记录到 RunTrace，沙箱状态保持不变

#### Scenario: 工具循环达到上限

- **WHEN** 同一工单的工具调用次数达到配置的最大步数
- **THEN** Agent 不再发起新的工具调用，转入 `Diagnose` 或 `Escalated` 并在 RunTrace 记录达到上限

### Requirement: 多策略检索与融合

系统 SHALL 在保留确定性词面基线的同时提供 BM25 检索与 BM25+向量混合检索。所有策略 MUST 返回统一的 `RetrievedEvidence` 字段（`docId`、`chunkId`、`title`、`docType`、`snippet`、`score`）。混合检索 MUST 对 BM25 与向量两路候选按 `docId#chunkId` 去重后融合排序，并 MUST 过滤相似度低于配置阈值的向量候选；嵌入向量 MUST 通过 `EmbeddingProvider` 端口获取，单元测试 MUST 使用确定性 embedding 实现而不依赖本地模型文件。

#### Scenario: BM25 基线命中文档

- **WHEN** 使用账号锁定工单拼装的查询调用 `Bm25Retriever`
- **THEN** 结果包含 `RB-ACC-001`，并带有合法的 `docId`、`chunkId`、`title`、`docType`、`snippet` 与非负 `score`

#### Scenario: 混合检索融合并去重

- **WHEN** BM25 与向量检索返回重叠候选，且各自存在满足阈值的独有候选
- **THEN** 混合结果按 `docId#chunkId` 去重，重叠候选排名得到两路信号加权，单路候选不会被丢失

#### Scenario: 低相关向量候选被阈值过滤

- **WHEN** 查询与所有文档的 BM25 得分均为 0，且向量相似度全部低于混合检索阈值
- **THEN** 混合检索返回空数组，不返回不相关噪音文档

### Requirement: 本地 GGUF 嵌入适配器

系统 SHALL 提供基于 `node-llama-cpp` 的本地 GGUF `EmbeddingProvider` 适配器，按需懒加载模型、可显式释放，并返回固定维度的稠密向量。适配器 MUST 接受显式模型路径或 `EMBEDDING_MODEL_PATH` 环境变量；路径缺失或无法加载时 MUST 抛出明确错误，不得静默伪造向量或回退到其他模型。

#### Scenario: 本地 GGUF 模型生成 512 维向量

- **WHEN** 使用本机 `bge-small-zh-v1.5-f16.gguf` 路径创建适配器并嵌入两段文本
- **THEN** 每段文本返回 512 维数值向量，相同文本重复嵌入结果一致

#### Scenario: 缺少模型路径时明确失败

- **WHEN** 未提供模型路径且 `EMBEDDING_MODEL_PATH` 为空时调用适配器
- **THEN** 适配器抛出包含配置提示的错误，不返回伪造向量
