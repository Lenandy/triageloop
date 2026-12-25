# Architecture Diagnosis 分析记录

Archify 内置 Code Analysis 的本地运行结果，分析对象是**当前工作树**（包含当时尚未提交的新文件，如 `web/src/pages/`、`server/src/insights/` 等）。

## 打开方式

- **在线工作台**（本地服务）：<http://127.0.0.1:56178>  
  打开后先看到架构图，点击「Code Analysis / 架构诊断」即可进入分析视图；服务在本次会话期间保持运行。
- **离线报告**：[repo.analysis.html](./offline/analysis/repo.analysis.html)  
  可直接用浏览器打开，不需要本地服务；包含 Atlas 星图、文件列表、问题卡片、源码证据和可复制的 AI 任务。
- 同目录的 `architecture.html` 是本次分析绑定的架构图副本；`offline/` 下是 `prepare` 生成的独立离线报告及原始数据。

## 本次结果摘要

- 生成耗时：约 12 秒（`prepare`，TypeScript adapter）
- 覆盖范围：分析 198 个源文件；按规则排除 44 个生成/测试文件；解析错误 0
- 发现：53 项（**error 0 / warning 22 / info 31**），off-diagram 3 项
- 未配置显式层级规则（`boundaries: null`），因此层级规则检查未运行；本次结果不代表运行时故障或完整正确性

### 优先关注

1. `web/src/pages/EvaluationsPage.tsx:223` — `EvaluationsPage` 圈复杂度 112（约 683 行）：这是可维护性信号，不是缺陷；可拆分为更小的子组件与纯函数来降低阅读和测试成本。
2. `web/src/pages/WorkbenchPage.tsx:59` — `WorkbenchPage` 圈复杂度 103（约 666 行）：同样是工作树中未提交的新页面，建议按职责拆分面板与状态逻辑。
3. `server/src/infra` 是双向 hub：有 7 个模块依赖它，它自身也依赖 7 个模块；后续扩展适配器时注意依赖方向，避免 infra 反向侵入核心领域。
4. 作者架构图与代码依赖并不完全一一对应（3 项 off-diagram、部分模块映射为 ambiguous）：图 01 是高层运行时视图，不展示每个新模块与依赖；这属于抽象层级差异。

> 该分析基于生成时的工作树快照；修改源码后可点击页面中的 **Re-analyze**，或重新运行 `code-analysis prepare` 更新报告。静态发现不等于运行时失败证明。
