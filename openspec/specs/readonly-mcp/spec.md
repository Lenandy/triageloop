# readonly-mcp Specification

## Purpose

通过 MCP（Model Context Protocol）stdio 服务向外部 MCP 客户端暴露 TriageLoop 的只读查询能力，便于 Agent 生态集成演示，同时从工具注册与后端白名单两层保证绝不暴露写操作、审批操作或密钥。

## Requirements

### Requirement: 只读 MCP stdio 服务

系统 SHALL 提供 `pnpm --dir server mcp`（`server/src/cli/mcp-server.ts`），使用 `@modelcontextprotocol/sdk` 通过 stdio 启动 MCP server，server 名称标识为 TriageLoop 只读服务。启动 MUST NOT 初始化 LLM、读取 `.env`、加载本地 GGUF 或监听网络端口；stdout MUST 仅用于 MCP 协议消息（日志/错误只能写 stderr）。默认数据来源为 `.data/runtime` 的 JSON 存储（`sandbox.json`/`tickets.json`/`traces/`）；当运行期文件不存在时 SHALL 只读回退到种子数据（内存 stores），且任何调用 MUST NOT 写入运行期文件或修改沙箱/工单/审批/Trace。

#### Scenario: 客户端列出只读工具

- **WHEN** MCP 客户端连接并调用 `tools/list`
- **THEN** 返回且仅返回 `get_user`、`get_device`、`check_service_status`、`get_ticket_history`、`list_tickets`、`get_ticket`、`get_run` 七个工具，每个工具带输入 schema 与 `readOnlyHint: true` 标注

#### Scenario: 无需真实模型环境启动

- **WHEN** 在未配置 `.env`、未加载 GGUF 的环境中启动 MCP server 并调用只读工具
- **THEN** 服务正常返回结果，不触发任何 LLM 请求

### Requirement: 只读工具行为与错误处理

`get_user`、`get_device`、`check_service_status`、`get_ticket_history` SHALL 复用现有只读 Agent 工具（`kind=read`）及 `ToolRegistry` Investigate 阶段校验；`list_tickets`/`get_ticket`/`get_run` SHALL 从 TicketStore/RunStore 读取并返回 `content` 文本与 `structuredContent { summary, data }`。不存在的 ticket/run、非法参数或工具失败 MUST 返回 MCP 工具错误（`isError: true` 或协议错误），不得使进程崩溃。

#### Scenario: 查询用户并返回结构化内容

- **WHEN** 客户端调用 `get_user({ userId: "U1008" })`
- **THEN** 返回 `U1008` 的沙箱用户信息（含 `accountStatus`、`locked`、`permissions`），`structuredContent.summary` 与 `structuredContent.data` 均存在

#### Scenario: 查询工单列表与不存在的工单

- **WHEN** 客户端调用 `list_tickets()` 后再调用 `get_ticket({ ticketId: "T-NOPE" })`
- **THEN** 前者返回当前工单列表与数量摘要；后者返回 `isError: true` 且消息说明工单不存在，服务仍可继续响应后续调用

#### Scenario: 非法参数被拒绝

- **WHEN** 客户端调用 `get_user({ userId: "" })` 或 `get_device({})`
- **THEN** 请求返回校验错误/MCP 工具错误，不返回伪造用户或设备数据

### Requirement: 写操作与审批不可通过 MCP 执行

MCP server MUST NOT 注册或暴露任何高风险写工具（`unlock_account`/`install_software`/`grant_permission`）、生命周期写工具（`update_ticket`/`escalate`）或审批/恢复操作；后端执行器 SHALL 维护只读白名单并拒绝任何未列出的工具名，工具注册仅使用只读工具集合（`kind=read`）。

#### Scenario: 调用写工具被拒绝

- **WHEN** MCP 客户端尝试 `tools/call` 名为 `unlock_account`、`install_software`、`grant_permission`、`update_ticket` 或 `escalate` 的工具
- **THEN** 调用失败（工具未找到/协议错误或后端只读拒绝），沙箱与工单状态保持不变，RunTrace/审批存储未被写入

#### Scenario: 只读执行器白名单

- **WHEN** 后端收到不在只读白名单中的工具名
- **THEN** 抛出明确只读错误，不调用 ToolRegistry 或任何 Store 写方法
