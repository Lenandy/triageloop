# ADR 0001：引导阶段的模块边界与工具拆分

- **状态**：Accepted
- **日期**：2026-12-17
- **关联变更**：`bootstrap-ticket-agent`（tasks 1.1–4.2）

## 背景

TriageLoop 的首个切片需要在不接真实模型、不接真实企业系统的前提下，打通“收单 → 带引用取证 → 诊断 → 审批 → 执行验证 → 收尾”的确定性闭环。后续切片会陆续替换为真实 LLM、BM25/混合检索、SQLite、跨进程审批恢复与 React 工作台，因此首版必须把模块边界、端口和持久化形状固定下来，同时避免过度设计。

约束：NestJS 12 官方脚手架 + TypeScript 6，NestJS 12 脚手架默认使用 `oxlint` 而不是 ESLint；用户要求新增依赖前先确认，因此本次不引入 `dependency-cruiser` 或额外 lint 依赖。

## 决策

### 1. 模块化单体与依赖方向

`server/src/` 按能力划分为：

- 无依赖共享内核：`contracts`（纯 Zod schema/类型与常量）；
- 核心能力：`agent`（状态机、上下文拼装、引用校验）、`llm`（`LlmClient` 端口与 `FakeLlm`）、`tools`（工具定义、注册表与内置 mock）、`rag`（`Retriever` 端口、查询拼装、`LexicalRetriever`）、`tickets` / `approvals` / `runs`（存储端口与审批应用服务）；
- 适配器：`infra`（JSON / InMemory 存储、种子与文档加载、原子写、重置）；
- 入口：`app.module.ts` / `app.*`（NestJS 组合根与健康检查）与 `cli`（重置脚本）。

允许的依赖方向：

```text
contracts ← 核心能力模块 ← infra 适配器 ← cli / Nest 组合根
```

- 核心能力模块不得 import `@nestjs/*`、`ai`、SQLite 驱动、HTTP 框架/网络模块，也不得直接 import `infra` 或 `cli`；
- Controller 不得直接 import `infra`；
- `server/` 任何源码不得依赖 `evals/`；
- 顶层模块之间不得出现循环依赖。

`server/scripts/check-boundaries.mjs` 使用已安装的 TypeScript 编译器 API 静态解析 import/export/动态 import/require，检查上述硬规则与顶层模块环，并通过 `pnpm check:boundaries` 执行。它等价于 HANDOFF 2.7 要求的 import 边界规则，但不需要新增 ESLint 或 dependency-cruiser 依赖。

### 2. 7 个 Agent 工具 + 2 个生命周期操作

- 模型可见的 Agent 工具共 7 个：4 个只读工具（`get_user`、`get_device`、`get_ticket_history`、`check_service_status`）和 3 个高风险写工具（`unlock_account`、`install_software`、`grant_permission`）；
- `update_ticket` 与 `escalate` 属于编排器内部的生命周期操作（`kind=lifecycle`、`modelVisible=false`），不暴露给模型；
- `ToolRegistry` 统一做 Zod 参数校验、阶段白名单（只读工具仅允许 `Investigate`/`Verify`，写工具仅允许 `Act`，生命周期操作仅允许 `lifecycle`）以及高风险工具的审批记录（工具名 + 参数）匹配校验。

这样既保持模型可见工具贴近 HANDOFF 的 5~7 个目标，又覆盖三类工单所需的全部动作，同时把“模型不能自己写工单/升级/绕过审批”固定在代码层。

### 3. 首版使用确定性适配器

- `LlmClient` 首版实现为脚本化 `FakeLlm`：`model=fake-llm-v1`，usage 标记 `source="fake"`、token/成本为 `null`，不伪造真实模型数字；
- `Retriever` 首版实现为 `LexicalRetriever`（ASCII 词 + 中文二元组重叠打分），在类注释与 `note` 中明确标注**非 BM25 基线**，用于验证引用链路，S2 再增加 BM25/混合检索与 Recall@5/MRR 对比；
- 存储首版为原子写的 JSON 文件 + 单测用 InMemory 实现；审批暂停上下文保存在进程内，Trace 与审批决定落盘；跨进程恢复、参数修改与幂等键留到后续 `add-approval-gate` 切片；
- 上下文使用确定性的字符预算（默认 12,000 字符）模拟 token 预算，裁剪顺序为：系统/输出 schema 不可裁 → 旧假设/已排除假设 → 低分片段与旧工具摘要 → 工单 → 最高分片段/最新摘要 → 未决问题 → 已确认事实。

## 后果

- 新增工具只需新增工具文件、在 `tools/builtin/index.ts` 注册并补测试，不需要改编排循环；
- 新增检索策略只需实现 `Retriever` 接口，现有 `LexicalRetriever` 可保留作对照基线；
- 接入真实 LLM 时只需实现 `LlmClient` 适配器并替换注入，编排、工具注册表和 Trace 不变；
- 代价：首版词面检索召回有限、字符预算不等于真实 token 计数；审批暂停仍为进程内状态，重启恢复与重复执行幂等尚未覆盖；这些均在后续切片中按计划补齐。
