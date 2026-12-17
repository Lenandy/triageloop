# 理解关记录

> 每个切片完成后，用问题检查用户是否真正理解**职责、数据流、设计取舍、失败模式与测试**。新记录追加到文末，不覆盖历史。
>
> 规则：先由用户用自己的话回答；AI 再给出反馈（掌握 / 部分掌握 / 需补课）并补充遗漏要点。只记录真实回答与反馈，不代写用户回答。

## 记录索引

| 切片 / 日期 | 问题数 | 状态 | 关联提交 |
|---|---|---|---|
| S1 / 2026-12-17 | 5 | 待回答 | `02db522` |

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
