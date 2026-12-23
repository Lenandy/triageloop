# ADR 0011：SQLite 运行期存储与并发锁

- **状态**：Accepted
- **日期**：2026-12-23
- **关联变更**：`add-sqlite-runtime-locks`

## 背景

TriageLoop 运行期数据此前保存在多个 JSON 文件（sandbox/tickets/approvals/paused-runs/traces）。JSON 原子写能防半写文件，但缺少事务/索引；`ApprovalService.decide` 与 `TicketAgent.resume`/`runTicket` 的读-校验-写序列在并发 async 调用下会交错，导致同一审批被重复决定或同一暂停运行被重复恢复执行。Node 26 内置 `node:sqlite`，可在不新增依赖的前提下提供可选 SQLite 持久化；同时需要核心层并发锁保护所有存储实现（JSON/SQLite/InMemory）。

## 决策

1. **可选 SQLite 存储**
   - `TRIAGELOOP_RUNTIME_STORE`（或 `CreateDefaultRuntimeOptions.runtimeStore`）支持 `json`（默认）与 `sqlite`；非法值抛 `RuntimeStoreConfigError`（消息含变量名）。
   - 数据库 `<runtimeDir>/triageloop.sqlite`；表 `sandbox_state`、`tickets`、`approvals`（`run_id` 索引）、`runs`（`started_at` 索引）、`paused_runs`；每行保存经 Zod 校验的 JSON 文档 + 查询列。
   - `SqliteSandboxStore`/`SqliteTicketStore`/`SqliteApprovalStore`/`SqliteRunStore`/`SqlitePausedRunStore` 实现现有端口；每次操作打开独立 `DatabaseSync` 并在 `finally` 关闭，写连接启用 `PRAGMA journal_mode=WAL`、`busy_timeout=5000`，多行操作 `BEGIN IMMEDIATE` 事务；读取校验行内 JSON 与 schema，错误抛 `SqliteRuntimeError`（含 dbPath）。
   - `resetRuntimeData` 同时重置 JSON 与 SQLite（传入已加载 seed，默认保留 runs，`all: true` 清空 runs），`resetFiles` 包含 `triageloop.sqlite`。
   - 默认仍为 JSON，避免破坏既有数据与测试；启用 SQLite 前执行 `pnpm --dir server reset:sandbox` 初始化。
2. **MCP 只读 SQLite**
   - `createDefaultMcpContext` 支持 `runtimeStore`/env；sqlite 模式且 db 存在时用 `readOnly: true` 的 SQLite stores（不建 schema/不写）；db 缺失时回退 `InMemorySandboxStore`/`InMemoryTicketStore`/`InMemoryRunStore`，不创建任何文件。
3. **核心并发锁**
   - 新增核心模块 `server/src/concurrency/keyed-lock.ts`：`KeyedLock.runExclusive(key, task)` 与 `InMemoryKeyedLock`（Map 维护每 key tail，异常 finally 释放并清理，不同 key 独立并行）；边界脚本将 `concurrency` 加入 `CORE_MODULES`，并禁止核心模块直接 import `node:sqlite`。
   - `ApprovalService.decide` 在输入校验后按 `approval:<approvalId>` 串行 get/校验/保存 → 并发第二个调用得到 `ALREADY_DECIDED`。
   - `TicketAgent.resume` 按 `run-resume:<runId>` 串行整个快照恢复/删除；`TicketAgent.runTicket` 按 `ticket-run:<ticketId>` 串行整个执行；异常自动释放。
   - `app-runtime` 创建共享 `InMemoryKeyedLock` 注入 TicketAgent 与 ApprovalService；options 可注入自定义锁。
4. **边界与限制**
   - 并发锁是进程内语义互斥；SQLite WAL/`busy_timeout`/事务保证跨进程存储一致性，但多实例同时对同一审批/运行做业务决策需要未来引入数据库租约/分布式锁。README 与 ADR 已明确。
   - 不提供 JSON→SQLite 自动迁移；回退删除/忽略 `triageloop.sqlite` 或设置回 `json` 即可。
5. **测试**
   - `concurrency/keyed-lock.spec.ts`：同 key 串行、不同 key 并行、异常释放。
   - `infra/sqlite-stores.spec.ts`：五 store 往返/重启、sort/索引查询、reset 默认/all 双存储、只读拒绝写、缺失 DB/坏 JSON/schema 错误、环境变量解析、并发多实例写入。
   - `approvals/approval-service.spec.ts`：延迟 store 强制交错下并发 decide 恰一成功。
   - `agent/ticket-agent-durable.spec.ts`：并发 resume 恰一成功、仅一次 action。
   - `runtime/sqlite-runtime.spec.ts`：SQLite 运行时暂停→并发审批→并发恢复→重启持久化→reset，及 `TRIAGELOOP_RUNTIME_STORE` 选择/非法值。
   - `mcp/mcp-server.spec.ts`：SQLite 只读读取与缺 DB 回退不创建文件。

## 后果

- 可选择 SQLite 获得单文件、事务化运行期存储；默认 JSON 用户无感。
- 进程内并发请求不再重复 decide/resume/runTicket；多次并发恢复只有一个成功并删除快照。
- `node:sqlite` 要求 Node >=22.5（项目 CI/运行时为 Node 26）；每次操作连接开销适合本地服务台规模。
- 多进程/多实例业务互斥仍未实现，已在限制中说明。
