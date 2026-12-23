# Proposal: add-sqlite-runtime-locks

## Why

当前运行期数据分散在多个 JSON 文件（sandbox/tickets/approvals/paused-runs/traces），所有读改写没有数据库事务，且多请求并发操作同一审批或同一暂停运行时可能出现“重复决定”或“重复恢复执行”的竞态。使用 Node 26 内置 `node:sqlite`（无需新增依赖）提供可选 SQLite 运行期存储，并为审批决定/运行恢复/工单运行增加按键串行化的并发锁，可提升本地持久化与并发安全性，同时保留现有 JSON 默认行为与全部核心端口。

## What Changes

- 新增基础设施 SQLite 适配器（`server/src/infra/sqlite-database.ts`、`sqlite-stores.ts`）：
  - `<runtimeDir>/triageloop.sqlite`，表 `sandbox_state` / `tickets` / `approvals` / `runs` / `paused_runs`，保存校验后的 JSON 文档并带关键查询列/索引；
  - `SqliteSandboxStore` / `SqliteTicketStore` / `SqliteApprovalStore` / `SqliteRunStore` / `SqlitePausedRunStore` 实现现有端口，读写使用 Zod 校验、WAL、`busy_timeout`，支持 `readOnly` 只读连接；
  - `resetRuntimeData` 同时重置 JSON 与 SQLite（默认保留 `runs`，`--all` 清空 runs）；`createDefaultTicketRuntimeService` 通过 `runtimeStore: 'sqlite'` 或环境变量 `TRIAGELOOP_RUNTIME_STORE=sqlite` 选择 SQLite（默认仍为 `json`）；非法值给出明确配置错误；
  - MCP 只读上下文在 sqlite 模式下读取 SQLite（只读连接，不创建文件），数据库不存在时回退到种子内存数据。
- 新增核心并发模块 `server/src/concurrency/keyed-lock.ts`：`KeyedLock` 端口与 `InMemoryKeyedLock` 实现（按 key 串行、不同 key 并行、异常后释放、无残留）。
- 将锁接入核心：
  - `ApprovalService.decide` 按 `approval:<approvalId>` 串行，保证并发决定只有一个成功，其余得到 `ALREADY_DECIDED`；
  - `TicketAgent.resume` 按 `run-resume:<runId>` 串行，保证并发恢复只执行一次，其余得到 `RUN_NOT_PAUSED`；
  - `TicketAgent.runTicket` 按 `ticket-run:<ticketId>` 串行；
  - `app-runtime` 共享同一个锁实例；锁可通过 options 注入（测试/扩展）。
- 补充单元/集成测试：SQLite 五种 store 往返/重置/重启持久化、SQLite 运行时完整审批恢复、并发 decide/resume、锁异常释放与不同 key 并行、非法环境变量、MCP SQLite 只读/回退。
- 更新 README、ADR 0011、边界脚本（`concurrency` 列为核心模块）、OCR 与理解关记录。

**本 change 不做**：替换默认 JSON 存储、数据迁移工具（JSON→SQLite）、SQLite 加密、跨进程/多实例分布式语义锁（SQLite WAL + busy_timeout 保证存储层一致性；服务级互斥锁为进程内，已在文档说明）、认证/多租户。
