# sqlite-runtime-locks Specification

## Purpose

为 TriageLoop 增加基于 Node 内置 `node:sqlite` 的可选 SQLite 运行期存储，并通过核心 KeyedLock 串行化并发审批决定、运行恢复与同工单运行，保证本地持久化可恢复且不发生重复决策/重复恢复执行。

## Requirements

### Requirement: SQLite 运行期存储适配器

系统 SHALL 提供实现现有端口（`SandboxStore`/`TicketStore`/`ApprovalStore`/`RunStore`/`PausedRunStore`）的 SQLite 适配器，数据库位于 `<runtimeDir>/triageloop.sqlite`，使用 Node 内置 `node:sqlite`（不新增第三方数据库依赖），启用 WAL 与 `busy_timeout`，所有写入/读取 MUST 经 Zod schema 校验。系统 SHALL 通过 `runtimeStore: 'sqlite'` 或环境变量 `TRIAGELOOP_RUNTIME_STORE=sqlite` 启用（默认 `json` 不变）；非法值 MUST 抛出包含变量名的配置错误。`resetRuntimeData` MUST 同时重置 JSON 与 SQLite 数据：默认恢复 seed sandbox/tickets、清空 approvals/paused-runs 并保留 runs；`all: true` 时 MUST 清空 runs。

#### Scenario: SQLite 五种 store 往返与重启持久化

- **WHEN** 使用 SQLite 存储写入 sandbox/ticket/approval/trace/paused snapshot 后重新创建 store 实例读取
- **THEN** 读回数据与写入一致，ticket/sandbox 保留 seed 顺序与校验，approval 可按 runId 查询，trace 列表按 startedAt 排序

#### Scenario: SQLite 重置语义

- **WHEN** 调用 `resetRuntimeData`（默认或 `all: true`）
- **THEN** sandbox/tickets 恢复 seed、approvals/paused-runs 清空；默认保留 runs，`all: true` 清空 runs；JSON 与 SQLite 均被重置

#### Scenario: 运行时选择与环境变量

- **WHEN** `createDefaultTicketRuntimeService({ runtimeStore: 'sqlite' })` 或 `TRIAGELOOP_RUNTIME_STORE=sqlite`
- **THEN** 使用 SQLite stores 完成工单暂停→审批→恢复；`TRIAGELOOP_RUNTIME_STORE` 为未知值时创建失败并提示该变量名

#### Scenario: 读取缺失/损坏 SQLite

- **WHEN** SQLite 数据库文件不存在或行内 JSON 损坏/不符合 schema
- **THEN** 抛出清晰错误（提示先执行 sandbox reset 或说明数据库/记录无效），不静默返回伪造数据

### Requirement: 并发审批/恢复锁

核心 SHALL 提供 `KeyedLock` 端口与 `InMemoryKeyedLock` 实现，同一 key 的任务 MUST 串行执行，不同 key MAY 并行；任务抛错后 MUST 释放锁且不留下悬挂等待者。`ApprovalService.decide` MUST 按 `approval:<approvalId>` 串行；`TicketAgent.resume` MUST 按 `run-resume:<runId>` 串行；`TicketAgent.runTicket` MUST 按 `ticket-run:<ticketId>` 串行。锁实例 MUST 可通过 options 注入，默认每个服务/Agent 内部创建；`app-runtime` MUST 共享同一锁实例。

#### Scenario: 并发审批只有一个成功

- **WHEN** 同一 approval 同时收到 approved 与 rejected 两个 `decide` 调用
- **THEN** 恰好一个成功并持久化，另一个以 `ApprovalServiceError` 的 `ALREADY_DECIDED` 失败；最终持久化状态与成功结果一致

#### Scenario: 并发恢复只执行一次

- **WHEN** 同一 runId 同时调用两次 `resume`
- **THEN** 恰好一次成功完成并删除暂停快照，另一次以 `AgentResumeError` 的 `RUN_NOT_PAUSED` 失败；不会重复执行高风险工具或覆盖 trace

#### Scenario: 锁异常释放与不同 key 并行

- **WHEN** 同一 key 的前一个任务抛错，或两个不同 key 的任务同时运行
- **THEN** 同一 key 的后续任务仍可执行；不同 key 的任务可并行完成（不相互阻塞）

### Requirement: MCP 在 SQLite 模式下只读

`createDefaultMcpContext` SHALL 在 `runtimeStore: 'sqlite'`（或环境变量 `TRIAGELOOP_RUNTIME_STORE=sqlite`）且数据库存在时使用 SQLite stores 的只读连接返回当前 sandbox/ticket/trace；数据库不存在时 MUST 回退到内存 seed 数据且 MUST NOT 创建 SQLite 数据库文件或其他运行期文件。只读模式下任何写操作 MUST 失败且不影响数据库。

#### Scenario: MCP 只读 SQLite

- **WHEN** SQLite 模式下通过 `createDefaultMcpContext({ runtimeStore: 'sqlite' })` 读取用户或工单
- **THEN** 返回 SQLite 中当前值；数据库缺失时返回 seed 值且 runtimeDir 下不产生 `triageloop.sqlite`

#### Scenario: MCP 只读连接拒绝写入

- **WHEN** 通过只读 SQLite store 尝试 `write`/`save`/`reset`
- **THEN** 抛出错误且数据库内容不变
