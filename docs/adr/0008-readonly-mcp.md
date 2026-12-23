# ADR 0008：只读 MCP stdio 薄封装

- **状态**：Accepted
- **日期**：2026-12-22
- **关联变更**：`add-readonly-mcp`

## 背景

TriageLoop 已有 4 个只读 Agent 工具（`get_user`、`get_device`、`check_service_status`、`get_ticket_history`）、本地 JSON 沙箱/工单/Trace 存储，以及完整 REST/SSE/CLI。为了让外部 MCP 客户端（Claude Desktop、OpenCode 等）能够直接查询本地工单与运行轨迹，同时不破坏“高风险写操作必须人工审批”的安全边界，增加一个只读 MCP 薄封装。用户批准使用官方 `@modelcontextprotocol/sdk@^1.32.3`。

## 决策

1. **官方 SDK + stdio 传输**
   - 使用 `@modelcontextprotocol/sdk` 高层 `McpServer` + `StdioServerTransport`，server info `{ name: 'triageloop-readonly', version: '0.1.0' }`；
   - 仅提供 stdio：不监听 HTTP 端口、不需要 OAuth/鉴权、不在 stdout 打印日志（stdout 只允许协议帧，启动错误用 `console.error`）；
   - 入口 `server/src/cli/mcp-server.ts` 不调用 `loadEnvFileIfPresent`，不初始化 LLM、不加载 GGUF、不依赖 `.env`。

2. **只读工具范围（7 个）**
   - 复用只读 Agent 工具：`get_user`、`get_device`、`check_service_status`、`get_ticket_history`，通过 `ToolRegistry` 以 `Investigate` 阶段调用，但构造 registry 时**只注册 `createBuiltinTools(...).filter(tool => tool.kind === 'read')`**；业务参数校验复用现有工具 Zod schema（MCP schema 校验 + ToolRegistry 校验两层）；
   - 运行时只读查询：`list_tickets`、`get_ticket`、`get_run`，直接读取 `TicketStore`/`RunStore`；
   - 所有工具注册 `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`。

3. **只读安全边界**
   - MCP **不注册** `unlock_account`/`install_software`/`grant_permission`/`update_ticket`/`escalate`，也不暴露任何 `approve`/`reject`/`resume` 操作；
   - `ReadOnlyMcpBackend.invokeTool` 先检查 7 个工具的只读白名单；不在白名单直接抛 `Tool "... is not available: TriageLoop MCP server is read-only`，不触碰 ToolRegistry/Store；
   - 调用方尝试 `unlock_account` 等写工具时 SDK 返回 `MCP error -32602: Tool ... not found`（或 `isError: true`），进程不崩溃且沙箱/工单/审批/Trace 不被修改。

4. **数据来源与无副作用**
   - 默认 `createDefaultMcpContext()`：`runtimeDir = getDefaultRuntimeDir()`（支持 `TRIAGELOOP_RUNTIME_DIR`），`seedDir = getDefaultSeedDir()`；
   - 当 `sandbox.json` 与 `tickets.json` 都存在时使用 `JsonSandboxStore`/`JsonTicketStore`/`JsonRunStore` 只读方法；缺失时用 `loadSandboxSeed` 后构造 `InMemorySandboxStore`/`InMemoryTicketStore` 只读回退，不自动 reset、不写运行期文件；
   - `get_run` 用 `JsonRunStore`（traces 目录不存在时 list 返回空），不写入。

5. **返回格式与错误处理**
   - 成功返回 `CallToolResult`：`structuredContent: { summary, data }` + `content: [{ type: 'text', text: `${summary}\n\n${JSON.stringify(data, null, 2)}` }]`，兼容支持 structuredContent 与只读 text 的客户端；
   - 缺失 ticket/run、非法参数（如 `get_device {}`）统一捕获为 `{ isError: true, content: [...] }`，后续调用仍可用；
   - 不把异常抛到 MCP 进程顶层，CLI 只在 `runStdioMcpServer` 初始化失败时输出 stderr 并设置 `process.exitCode=1`。

6. **测试**
   - `server/src/mcp/mcp-server.spec.ts` 用 SDK `Client` + `InMemoryTransport.createLinkedPair()` 覆盖：`tools/list` 恰好 7 个且 `readOnlyHint=true`；4 个只读 Agent 工具、3 个运行时查询的成功返回；缺失记录/非法参数 `isError` 且服务可继续；所有写工具调用被拒绝且 stores 前后深度相等；直接调用后端白名单拒绝写工具；runtime 缺失时 seed fallback 不写文件；runtime 存在时读取不写文件；
   - 真实 stdio 冒烟：用 SDK `StdioClientTransport` 启动 `pnpm --dir server mcp`，验证 `tools/list`、`get_user`、`list_tickets` 以及写工具被拒（`isError=true`）。

## 后果

- 外部 MCP 客户端可以安全地查询 TriageLoop 沙箱与运行数据，适合演示 Agent 工具生态；不能通过 MCP 绕过人工审批执行写操作。
- `@modelcontextprotocol/sdk` 带来一些传递依赖（hono/express/ajv 等），但只用于本地 stdio，不启动 HTTP；
- 只读 MCP 是独立进程，不依赖服务端 API 进程；默认读取 `.data/runtime` 当前文件，fallback 读取种子快照；
- 新模块 `mcp` 不是 core 模块，依赖 `contracts/infra/tickets/runs/tools`；核心模块不反向依赖 `mcp`，边界检查保持 0 环。
