# Design: add-sqlite-runtime-locks

## Context

Node 26（项目与 CI 运行时）已内置 `node:sqlite`（`DatabaseSync`），无需批准新依赖。现有 JSON stores 有原子文件写但缺少多记录事务/查询索引，且 `ApprovalService.decide` 与 `TicketAgent.resume/runTicket` 的读-校验-写序列在并发 async 调用下可能交错：两个 decide 都读到 pending，或两个 resume 都读到同一暂停快照并重复执行。默认 JSON 存储与现有测试依赖保持不变；SQLite 作为可选运行期存储，锁作为核心能力同时保护 JSON/SQLite/InMemory 存储。

## Goals / Non-Goals

**Goals**：`node:sqlite` SQLite 适配器实现 5 个现有 store 端口；环境变量/选项选择；reset 同步双存储；MCP 只读 SQLite；核心 KeyedLock 串行 decide/resume/runTicket；异常释放；并发测试覆盖（含 SQLite 运行时端到端）；文档化边界。

**Non-Goals**：改变默认 JSON 存储、JSON→SQLite 自动迁移、第三方 SQLite 驱动、加密、跨进程/多实例分布式语义锁、把 Trace 拆表、认证多租户。

## Decisions

1. **模块与边界**
   - 新增核心模块 `server/src/concurrency/keyed-lock.ts`（只依赖 Promise，可被 approvals/agent/runtime 引用，无环）；`server/scripts/check-boundaries.mjs` 将 `concurrency` 加入 `CORE_MODULES`。
   - 新增 infra 文件 `sqlite-database.ts`（路径/打开/PRAGMA/schema/事务/错误/配置解析）与 `sqlite-stores.ts`（五个 store 实现 + `resetSqliteRuntimeData`）。仅 `infra` 可 import `node:sqlite`（核心禁止数据库驱动；`CORE_FORBIDDEN_SPECIFIERS` 增加 `node:sqlite` 以保持约束）。
2. **SQLite 连接与事务**
   - 每次 store 操作通过 `withSqliteDatabase` 打开独立 `DatabaseSync` 并在 `finally` 关闭，避免 Windows 文件句柄占用与生命周期管理；写连接设 `PRAGMA busy_timeout=5000`、`PRAGMA journal_mode=WAL`、`PRAGMA foreign_keys=ON` 并 `CREATE TABLE IF NOT EXISTS`；只读连接（MCP）先检查文件存在再 `new DatabaseSync(path, { readOnly: true })`，不建 schema/不创建文件。
   - 表：`sandbox_state(id INTEGER PRIMARY KEY CHECK(id=1), state_json, updated_at)`；`tickets(id PK, data_json, updated_at)`；`approvals(id PK, run_id, data_json, updated_at)` + `run_id` 索引；`runs(run_id PK, ticket_id, started_at, data_json, updated_at)` + `started_at` 索引；`paused_runs(run_id PK, ticket_id, approval_id, data_json, updated_at)`。
   - 读时检查 `data_json` 为字符串并 `JSON.parse` 后交给对应 Zod schema；缺失/损坏/非法记录抛 `SqliteRuntimeError`（含 dbPath），缺失数据库写连接提示先执行 sandbox reset。`runId` 写入前校验 `/^[A-Za-z0-9._-]+$/` 与 JSON store 保持一致。
   - 多行操作（reset/seed）用 `BEGIN IMMEDIATE` + `COMMIT/ROLLBACK`。
3. **配置与组合根**
   - `resolveRuntimeStoreKind(env)`：空/`json`→`json`，`sqlite`→`sqlite`，其他抛 `RuntimeStoreConfigError`（消息含 `TRIAGELOOP_RUNTIME_STORE`）。`CreateDefaultRuntimeOptions.runtimeStore` 优先于 env。
   - `createDefaultTicketRuntimeService` 按模式组合 stores，创建共享 `InMemoryKeyedLock` 注入 `TicketAgent` 与 `ApprovalService`。
   - `resetRuntimeData` 在 seed 校验后重置 JSON，并调用 `resetSqliteRuntimeData`（传已加载 seed，`all` 控制 runs 清空）；`resetFiles` 增加 `triageloop.sqlite`。
   - MCP `createDefaultMcpContext` 增加 `runtimeStore`；sqlite 模式且 db 文件存在时用只读 SQLite stores，不存在时回退 `InMemorySandboxStore`/`InMemoryTicketStore`/`InMemoryRunStore`，不创建文件。
4. **并发锁**
   - `KeyedLock` 接口 `runExclusive<T>(key, task): Promise<T>`；`InMemoryKeyedLock` 用 `Map<string, Promise<void>>` 维护每个 key 的 tail：新任务等待前一个 tail 完成，再执行；`finally` resolve 本次 gate 并仅在 tail 仍是自己时删除 map 项，保证异常不阻塞后续任务、不同 key 独立并行、无内存泄漏。
   - `ApprovalServiceOptions.lock?`（默认 new InMemoryKeyedLock）：`decide` 在输入 schema 校验后以 `approval:<id>` 包裹 get/校验/modifiedArgs/save；并发第二个调用等待后看到 decided → `ALREADY_DECIDED`。
   - `TicketAgentOptions.lock?`（默认 new InMemoryKeyedLock）：`resume` 以 `run-resume:<runId>` 包裹整个读快照/审批/恢复/删除快照；`runTicket` 以 `ticket-run:<ticketId>` 包裹整个执行。
   - 锁是进程内语义互斥；SQLite 的 WAL + `busy_timeout` 与单语句 upsert/事务保证跨进程存储一致性，但多实例同时对同一审批/运行做业务决策不在本切片范围（文档明确）。
5. **测试**
   - `sqlite-stores.spec.ts`：五 store 往返/重启持久化、校验、reset 默认/all、缺失 DB/坏 JSON 错误、只读拒绝写、并发多实例写入。
   - `concurrency/keyed-lock.spec.ts`：同 key 串行/不同 key 并行/异常释放。
   - `approval-service.spec.ts`：并发 decide（可注入慢 store 确保交错）恰一成功；`ticket-agent` 并发 resume 恰一成功且仅一次动作；SQLite 运行时端到端暂停→审批→并发恢复→持久化验证。
   - `mcp-server.spec.ts`：sqlite 模式读取、缺 DB 回退且不创建文件。

## Risks / Trade-offs

- 每次操作打开/关闭 SQLite 连接有少量开销；本地单用户/少量工单场景可接受，且避免连接生命周期与 Windows 文件锁问题。
- SQLite 默认关闭（`TRIAGELOOP_RUNTIME_STORE` 未设置为 `json`），避免破坏现有 JSON 数据与全部既有测试；用户可显式启用。
- 并发锁为进程内，无法阻止两个独立进程同时 decide/resume；SQLite 写事务能防止文件损坏但语义互斥仍需单实例或未来引入数据库租约锁。
- `node:sqlite` 要求 Node >=22.5；项目 CI/运行时已固定 Node 26。

## Migration Plan

无需迁移；默认 JSON 不变。启用 SQLite：`TRIAGELOOP_RUNTIME_STORE=sqlite` 后运行 `pnpm --dir server reset:sandbox` 初始化数据库；回滚改回 `json` 或删除 `triageloop.sqlite` 即可。

## Open Questions

无。
