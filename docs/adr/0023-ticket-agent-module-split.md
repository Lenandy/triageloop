# ADR 0023：TicketAgent 拆分为协作者模块

- **状态**：Accepted
- **日期**：2026-12-26
- **关联 change**：`refactor-ticket-agent`
- **相关文档**：`docs/adr/0022-nest-module-layout.md`

## 背景

`server/src/agent/ticket-agent.ts` 此前约 1,250 行，单个 `TicketAgent` 类同时承担：

- `runTicket` / `resume` 入口与加锁；
- Triage / Investigate / Diagnose 阶段编排与 LLM 结构化输出包装；
- 工具调用与 `tool_call` / `tool_result` 追踪；
- 审批 Gate（`ApprovalRequest`、ticket 状态、`PausedRunSnapshot`）；
- 无审批路径和审批恢复路径两套 Act → Verify → 关闭工单流程；
- RunTrace 事件/状态迁移/终态与重放查询。

其中 `runTicketInternal` 约 440 行，`verifyApprovedAction` 约 130 行，`resumeFromSnapshot` 约 155 行；两条执行与验证路径存在重复逻辑，容易在后续修改中漂移。既有 `ticket-agent*.spec.ts` 已覆盖主要行为，且 `agent` 是纯 TypeScript 核心（不依赖 NestJS），适合做纯内部重构。

## 决策

将 `TicketAgent` 收敛为 public 入口与状态机编排，按职责拆出以下协作者（均位于 `server/src/agent/`）：

1. **`run-trace-recorder.ts` — `RunTraceRecorder`**
   - 负责 `recordEvent`（`seq` 递增、Zod 校验、落盘 `RunStore`、克隆并安全通知 `onTraceEvent`）、`moveState`、`finalizeRun`（`endedAt`/`latencyMs` 规则）以及 `deriveCurrentState`、`traceTerminalState`、`traceHasApprovalDecision`、`traceHasSuccessfulAction`、`traceHasPassedVerification` 查询。
   - 不依赖 tools/LLM，避免循环依赖。

2. **`agent-tool-runner.ts` — `AgentToolRunner`**
   - 统一工具调用：写 `tool_call` 事件、调用 `ToolRegistry.invoke`、写 `tool_result` 事件、维护 `toolSummaries`；保留可选 `approvalId`/`idempotencyKey` 字段及顺序。

3. **`structured-generation.ts` — `StructuredGeneration`**
   - 包装 `createStructuredOutput`：写 `structured_output` 事件、合并 usage、写 `llm_call` 事件；捕获 `StructuredOutputError` 后写 `STRUCTURED_OUTPUT_EXHAUSTED` 并通过注入的 `onExhausted` 回调返回升级结果（保持原事件顺序）。

4. **`run-analysis.ts` — Triage / Investigate / Diagnose 阶段函数**
   - `runTriagePhase`、`runInvestigatePhase`、`runDiagnosePhase` 接收显式 `RunAnalysisContext`；保留检索记录、工具步骤上限、EvidenceBoard 更新、确定性策略与 `diagnosis` 事件写入的原有顺序。

5. **`run-resolution.ts` — `resolveDiagnosis`**
   - 诊断后的引用校验、升级分支、工具解析、审批 Gate 调用与无审批路径分派；`failPlan`/`escalate`/`finalize` 由 `TicketAgent` 以回调注入，保持错误与 trace 行为不变。

6. **`run-approval-gate.ts` — `pauseForApproval`**
   - 校验 proposed args、创建并保存 `ApprovalRequest`、更新 ticket 为 `awaiting_approval`、迁移 `AwaitApproval` 并记录 `approval_requested`、finalize 并保存 `PausedRunSnapshot`、返回 `{ ...pausedRun, pendingApprovalId }`。

7. **`approved-action-verifier.ts` — `verifyApprovedAction`**
   - 纯迁移 `unlock_account` / `install_software` / `grant_permission` 的验证策略；工具调用、`expected`/`actual` 与 `reason` 文案逐字保持不变。

8. **`action-flow.ts` — `runNoApprovalActionFlow` / `runApprovedActionFlow`**
   - 合并 Act → Verify → 关闭工单流程的公共步骤（`invokeAction` 统一 Action 迁移与 `action_executed` 事件字段），并用显式选项保留两条路径差异：
     - 无审批路径：`approvalSkipped: true`、`approvalSkipReason: 'no_high_risk_action'`、`update_ticket` 生命周期动作、ticket 状态验证；
     - 审批恢复路径：`approvalId`、`idempotencyKey = runId:approvalId:tool`、重放跳过条件、`verifyApprovedAction` 与关闭工单。

9. **`approval-resume.ts` — `resumePausedRun`**
   - 负责读取暂停快照与审批单、权限/状态检查、trace 克隆与状态恢复、审批决定事件、拒绝升级、工具不匹配/未注册处理，并调用 `runApprovedActionFlow`；`TicketAgent.resume` 继续持有 `run-resume:<runId>` 锁。

10. **`run-types.ts`**
    - 内部类型 `ActiveRun`、`TraceEventNotification`、`StructuredCallOutcome`、`VerificationOutcome`；`AgentRunResult` 仍由 `ticket-agent.ts` 重新导出，保持 `agent/index.ts` 的 public 导出面不变。

### 依赖方向

```
run-types
  ├─ run-trace-recorder
  │    └─ agent-tool-runner
  ├─ structured-generation
  ├─ run-analysis
  ├─ run-approval-gate
  ├─ approved-action-verifier
  ├─ action-flow
  ├─ run-resolution
  └─ approval-resume
TicketAgent ── 组合以上协作者，保留入口、锁、FSM 顺序与回调分派
```

所有新增文件仍属于 `agent` 核心模块，不引入 NestJS/HTTP/数据库驱动依赖；`check:boundaries` 保持 0 cycle。

## 保持不变的约束

- `TicketAgentOptions`、`AgentRunResult`、`TicketAgent.runTicket`、`TicketAgent.resume` 与 `agent/index.ts` 导出保持源码兼容；
- 锁 key 不变：`ticket-run:<ticketId>`、`run-resume:<runId>`；
- 所有 prompt、Zod Schema、决策策略、引用校验、工具注册表/工具行为不变；
- RunTrace 事件类型、顺序、`seq` 编号、payload 字段（含可选 `approvalSkipped` / `approvalId` / `idempotencyKey` / `policyRule` / `structuredOutputFailure`）与终态规则不变；
- `ApprovalRequest`、`PausedRunSnapshot` 与 RunTrace 的持久化格式不变；
- HTTP API/SSE/CLI/Web/agents 均无行为变更。

## 影响与验证

- `ticket-agent.ts` 从约 1,250 行降至约 350 行，`runTicketInternal` 约 150 行，编排顺序在一屏内可读；新增协作者集中于各自文件。
- 新增 `run-trace-recorder.spec.ts` 单元测试；既有 `ticket-agent*.spec.ts`（成功关闭、审批暂停/批准/拒绝/修改参数、重启恢复、重复恢复/重放、结构化输出修复与耗尽）不做语义修改。
- 验证命令：`pnpm --dir server typecheck`、`lint`、`test`、`test:e2e`、`build`、`check:boundaries`、`pnpm --dir web typecheck`、`pnpm --dir web build`、`pnpm --dir agents typecheck`、`pnpm --dir agents test`、`openspec validate refactor-ticket-agent --strict`。

## 权衡与风险

- 拆分为多个协作者增加了文件数与显式参数传递，但换来了职责边界清晰与可独立测试；不引入通用工作流引擎或每状态一个类，避免过度抽象。
- 最大的风险是 trace 字段/顺序与 replay 语义漂移；通过迁移前既有的 characterization 测试、逐项机械迁移、每一步运行 agent/runtime/API 测试和最终全量验证降低风险。
- 若需回滚，直接 revert 该重构提交即可；无数据/格式迁移。
