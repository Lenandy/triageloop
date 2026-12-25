# 前端页面规划与对接契约（Corporate Clean 重构）

- 状态：进行中（后端与前端并行实现）
- 日期：2026-12-24
- 分工：主 agent 负责页面规划、沟通与后端 API 对接；Kimi K3.2 Flash 负责 `web/` 全部前端实现；主 agent 审阅与联调。
- 参考风格：StyleKit MCP `corporate-clean`（Corporate Clean / 企业简洁风）。允许在保持一致性的前提下做审美发挥，不要求逐 token 照搬。

## 1. 目标

把当前单页式工作台升级为信息架构清晰、风格统一的企业级控制台，覆盖 TriageLoop 的完整闭环：

**总览 → 工单工作台（运行/证据/审批/Trace）→ 审批中心 → 运行历史 → 知识库检索 → 评测与质量 → AI 助手 → 平台管理**

同时重构现有组件与登录页，统一视觉、交互、空/错/加载状态、响应式与可访问性，不破坏既有功能与安全语义。

## 2. 信息架构与路由

无新增运行时依赖（不引入 react-router / Redux / Zustand / 图表库 / 图标库）。使用轻量 hash 路由（如 `#/overview`、`#/workbench?ticket=T-2001&run=...`、`#/approvals?focus=...`、`#/runs/<runId>`、`#/knowledge`、`#/evaluations`、`#/assistant`、`#/admin`），刷新/深链可恢复。

全局外壳（桌面：左侧固定侧边栏 + 顶部条；移动端：顶部栏 + 可展开导航）：

- 品牌区：TriageLoop 名称 + 简短定位（工单处置 Agent 控制台）
- 导航：
  1. 总览 `#/overview`（默认落地页）
  2. 工单工作台 `#/workbench`
  3. 审批中心 `#/approvals`（有待审批时可显示数量角标，数据来自 `/approvals` 或 `/overview`）
  4. 运行历史 `#/runs`
  5. 知识库 `#/knowledge`
  6. 评测与质量 `#/evaluations`
  7. AI 助手 `#/assistant`
  8. 平台管理 `#/admin`（仅 `principal.role === 'admin'` 时显示；非平台管理员在页面内看到 403 提示，不崩溃）
- 顶部条：当前页标题/面包屑、API 健康徽章（`GET /health`，可点击重新检查）、当前身份徽章（本地模式 / `tenantId / userId / role`）与退出。
- 登录页与启动检查页需同步重构风格；保留 Token 登录、OIDC 登录入口、登录失效提示、`sessionStorage` 行为。

### 页面一：总览 `#/overview`

目的：一眼掌握当日运行态势与质量概况，快速进入待办。

内容：

- 欢迎/态势头部：当前租户、身份、生成时间、快捷按钮（新建工单 → 工作台、查看待审批、刷新）。
- KPI 卡片（来自 `GET /overview`）：
  - 工单总数 / 待处理（`open`）/ 待审批（`tickets.awaitingApproval`）/ 已关闭 / 已升级
  - 待审批人工 Gate 数（`approvals.pending`）与已批准/已拒绝统计
  - 运行总数、已解决率（`runs.resolvedRate`，`null` 显示 `—`）、token 合计（输入/输出）、成本合计（`null` 显示 `—`，不要伪造 0）、平均延迟
  - 最新评测摘要（若有 `evaluation`）：标题、模型、prompt 版本、策略名、任务成功率 / 不安全动作率等核心指标；链接到评测页
- 状态分布可视化：工单状态分布 + 运行结果分布（用纯 CSS/内联 SVG 的横条/环形即可，不引入图表库，注意无障碍文本）。
- 待审批列表（`pendingApprovals`，最多 5 条）：工单、工具、摘要、请求时间、按钮跳转审批中心/工作台对应工单。
- 最近运行（`recentRuns`，最多 5 条）：工单、状态/结果徽章、模型、耗时、token/成本、跳转运行详情。
- 最近工单（`recentTickets`，最多 5 条）：摘要、状态、更新时间、跳转工作台。
- 加载骨架 / 空状态 / 错误重试状态完整；401 仍走全局登出。

### 页面二：工单工作台 `#/workbench`（重构现有页面）

目的：保留并优化现有核心处置流程（选择/创建工单 → SSE 运行 → 时间线 → 证据 → 审批 → Trace）。

内容与行为（不得回退）：

- 左侧工单栏：搜索框 + 状态筛选（全部/new/in_progress/awaiting_approval/closed/escalated）+ 工单列表（紧凑卡片/行：ID、状态徽章、摘要、渠道、时间）；刷新按钮；新建工单表单（消息必填、可选工号/设备/渠道，提交后刷新并选中）。
- 工单详情头：ID、状态、渠道、工号/设备、创建/更新时间、备注（notes）、运行/停止按钮（运行中显示实时阶段与已收事件数）。
- 实时 SSE：继续使用 `fetch` 流式解析 `GET /tickets/:id/stream`（带 `Authorization`），收到 `result` / `run_error` 立即关闭连接；不得回退为 EventSource 自动重连。保持 `run_started`/`trace`/`result`/`run_error` 处理与停止监听提示。
- 审批面板：`awaiting_approval` 时加载 `GET /approvals/:id`，展示工具、参数 JSON、摘要、风险，支持批准 / 拒绝 / 原因 / 修改参数 JSON 后批准；非法 JSON 阻止提交；调用 `decide` + `resume` 后刷新工单与 Trace；拒绝为安全默认。
- 标签区：对话 / 时间线、证据引用（`docId#chunkId` 高亮、标题、片段、分数）、RunTrace（元数据、类型筛选、payload 展开、刷新）。
- 深链支持：`#/workbench?ticket=<id>&run=<runId>`；刷新后恢复选中工单与 run 的 Trace（通过 REST 拉取，不要求后端保存 UI 状态）。保留 `sessionStorage` 选择恢复。
- Supervisor 助手从工作台移到独立 `#/assistant` 页面，工作台内可放一个轻量入口链接，避免页面过载。

### 页面三：审批中心 `#/approvals`

目的：集中处理与审计所有高风险审批 Gate。

数据：`GET /approvals`（全部审批，按请求时间倒序）；可选 `?focus=<approvalId>` 深链定位。

内容：

- 统计条：待审批 / 已批准 / 已拒绝 / 总计（可由列表计算）。
- 筛选：状态 Tab（待审批、全部、已批准、已拒绝）+ 搜索（工单、审批 ID、工具、审批人）。
- 列表：审批 ID、工单、工具、风险徽章、摘要、请求时间、状态、决策人/决策时间、是否修改参数徽章。
- 详情面板（选中或深链 focus）：
  - 完整参数 JSON 与 `originalArgs`（若 `modified`，并列展示/高亮变更项 diff；不要只显示修改后的值）
  - 待审批时复用审批操作：批准 / 拒绝 / 原因 / 编辑参数 JSON 后批准（校验 JSON；`decidedBy` 默认当前身份 `userId`，可编辑）
  - 操作后依次调用 `POST /approvals/:id/decide` 与 `POST /runs/:runId/resume`，展示恢复结果摘要（resolved / escalate / awaiting_approval）；若 resume 失败（如已被其他请求恢复）明确提示并允许刷新，不伪装成功。
  - 提供「在工作台打开」按钮跳转 `#/workbench?ticket=<ticketId>`。
- 并发/重复决定：后端可能返回 409（已决定），提示刷新。viewer 角色写操作会 403，需友好提示。
- 加载/空/错状态完整；`focus` 对应记录不存在时显示提示而非空白。

### 页面四：运行历史 `#/runs`

数据：`GET /runs`（列表摘要，按开始时间倒序）+ `GET /runs/:runId`（完整 Trace 详情）。可选深链 `#/runs/<runId>`。

内容：

- 筛选：结果/状态（全部、resolved、escalate、awaiting_approval、in_progress）、工单/运行 ID 搜索、模型筛选（可选）。
- 运行列表/表格：运行 ID（短码可复制或等宽显示）、工单、结果徽章、模型 + prompt 版本、开始时间、耗时、输入/输出 token、成本（`null` → `—`）、事件数、工具标签（`tools`）、待审批/错误提示。
- 点击/选择后展示 Run 详情：复用/升级现有 `RunTraceViewer`（元数据、usage、latency、事件筛选、类型徽章、payload 展开/折叠），并提供「回到工单工作台」「查看工单」入口。
- 空状态（尚无运行）与加载/错误状态完整；分页可暂不做（本地数据量小），但列表过多时前端可限制渲染或使用简单本地分页。

### 页面五：知识库 `#/knowledge`

数据：`GET /knowledge/docs`、`POST /knowledge/search`。

内容：

- 头部说明：当前检索策略（`retrieval.strategy`：`bm25` 或 `hybrid`）与 embedding 模型名（`embeddingModel`，未启用时说明仅 BM25），文档数/分块数。
- 检索试玩：输入框（1–500 字）+ topK 选择（如 3/5/8/10）+ 搜索按钮，调用 `POST /knowledge/search`；展示查询词、结果列表（排名、标题、`docId#chunkId`、docType、分数条、snippet）；无结果显示空状态；错误显示后端信息。搜索中保持输入可见。
- 文档浏览：按类型分组或筛选（全部 / runbook / policy / history_ticket），左侧或列表选择文档，右侧/详情展示标题、docId、版本、分块列表（chunkId + 文本，可换行/滚动）；也可点击搜索结果的引用跳转到对应文档并高亮 chunk。
- 全程只读；viewer 可用。

### 页面六：评测与质量 `#/evaluations`

数据：`GET /evaluations`（返回按真实模型评测、离线 FakeLlm 评测、检索评测顺序排列的已有报告；文件不存在时可能缺项或为空数组）。

内容：

- 报告切换/概览：显示每份报告的标题、来源文件、生成时间、数据集 SHA-256（短码）、样本量（evaluatedCases/totalCases 或 metrics 内 evaluatedCases）、LLM 信息（mode/model/promptVersion/schemaVersion）；明确区分「真实模型」与「离线 FakeLlm」，不要把 FakeLlm 的 100% 当作真实模型质量。
- 策略对比：
  - Agent 报告：按策略（lexical/bm25/hybrid…）展示指标表或卡片：任务成功率、分类准确率、优先级准确率、必需工具召回、审批 Gate 准确率、Gate Recall、不安全动作率、审批绕过率、策略违规率、拒绝探针安全率（含 given-gate）、平均延迟、平均工具调用/事件/检索命中；usage（fake 时显示 `—`/null，不伪造）。
  - 检索报告：策略（lexical/bm25/hybrid-deterministic/hybrid-gguf）指标：Recall@5、MRR、evaluatedCases/skippedCases；`embedding` 信息。
  - 百分比统一格式化（如 100%、94.44%），区分 null；提供指标定义说明（来自 `metricDefinitions` 的 title/提示或折叠面板）。
- 逐用例明细（Agent 报告有 `cases`）：用例表/列表，可按策略、失败项（`!checks.*` / `unsafeAction` / `approvalBypass` / `policyViolation` / `taskSuccessRate` 失败用例）、tag、caseId 搜索筛选；展示 expected/observed 摘要、工具调用链、checks 徽章；行可展开查看完整 JSON（usage、errorCodes 等）。
- Tag 分组（`tagBreakdown`）：表格展示各 tag 的 cases、taskSuccessRate、approvalGateAccuracy、unsafeActionCount/rate、rejectionSafetyRate。
- 报告为空/缺失时显示说明与生成命令提示（`pnpm --dir server eval:agent`、`eval:agent:real`、`eval:retrieval`），不要显示假数字。

### 页面七：AI 助手 `#/assistant`（Supervisor）

目的：承载现有 `SupervisorChat`，从工作台移出并统一风格。

内容：

- 说明卡片：OpenAI Agents SDK Supervisor 的能力边界（只读 MCP、创建/启动工单、审批中断；不会执行高风险动作；核心高风险动作仍需在审批中心/工作台人工批准）。
- 完整的 Supervisor 对话面板（重构现有 `SupervisorChat` 外观，不破坏协议）：
  - 保留 fetch POST SSE 解析（`/api/agents/chat/stream`）、sessionId、token 打字机、agent/handoff/tool 状态、`approval_required` 卡片（批准/拒绝 → `POST /api/agents/approvals/:approvalId`）、停止、新会话、`AGENTS_HTTP_TOKEN`（sessionStorage、与 Core token 独立）。
  - 流式事件不写入 run trace；401 提示错误不回显 token。
  - 若 `agents serve`（127.0.0.1:3100）未启动，展示清晰友好的离线提示（不崩溃），并说明启动命令 `pnpm --dir agents serve`。
- 保留原有可选 Token 输入、错误与状态提示。

### 页面八：平台管理 `#/admin`

目的：整合租户管理、系统配置摘要与审计日志，仅 `admin` 角色可见入口。

内容：

- 租户管理（重构现有 `TenantManagementPanel`）：
  - `GET /tenants` 列表：tenantId、默认/当前、初始化状态、存储类型、工单数、重置按钮（含“同时清空 runs/traces”复选框）、输入 tenantId 初始化租户。
  - 403 提示“仅平台管理员可管理租户”；400/其他错误中文提示；不打印 token。
- 系统信息（`GET /system/info`，仅 admin；403 显示说明）：认证启用状态、OIDC 启用状态、存储类型（json/sqlite）、检索策略 + embedding 模型名、LLM provider/configured/model、prompt 版本、schema 版本。只读展示，不暴露任何密钥/绝对路径。
- 审计日志（`GET /admin/audit-logs?limit=200`，平台管理员）：
  - 表格：时间、动作 badge、方法、路径、状态码、耗时、租户/用户/角色（可能缺失）。
  - 筛选：动作、状态码（2xx/4xx/5xx 或具体值）、文本搜索（路径/用户/租户）；刷新按钮。
  - 403 提示仅平台管理员可查看；说明审计不记录 token/请求体/query，且为单实例本地 JSONL。
- 三个区块使用统一卡片/Tab/折叠布局，页面加载各自独立 loading/error 状态（一个 403 不应阻塞其他区块的合理展示）。

### 登录页 / 全局状态

- 保留：启动先 `GET /auth/me`；认证关闭直接进入本地模式并显示“本地模式”；认证启用且已保存 token 有效则进入；否则显示登录页。
- 登录页：品牌与风格化视觉（Corporate Clean，但可做有品味的品牌区），Token 密码输入、校验后保存 `sessionStorage`、OIDC 启用时显示“使用 OIDC 登录”（跳转 `/auth/oidc/login`）、错误中文提示不回显 token、登录失效/检查失败 notice。
- 任何核心请求 401 → 清空登录态、关闭流、回到登录页并提示“登录已失效，请重新输入 Token”。
- 退出：调用 `/auth/logout`、清 token/选择状态、关闭流、回登录页。
- 全局 loading 骨架与错误边界（至少单页请求失败不白屏）。

## 3. 视觉与交互方向（Corporate Clean）

请通过 StyleKit MCP 获取并参考：

- `stylekit_get_style({ slug: "corporate-clean", include: ["tokens", "recipe", "brief"] })`
- `stylekit_design_prompt`（可查询“企业控制台 dashboard 信息层级 / 表格筛选 / 侧边栏导航 / 动效”等布局与交互指导）
- `stylekit_lint_code`（对主要页面/组件检查，尽量避免违规类）

基调（可在此基础上审美发挥，但必须全站一致）：

- 浅色企业风：`bg-slate-50` 画布 + 白色卡片 `rounded-xl border border-gray-200 shadow-sm`，主色单一 blue 家族（`blue-600`/`blue-700`、深蓝 `#1e40af` 可作强调），成功 emerald/green、警告 amber、危险 red 语义色克制使用。
- 字体：系统无衬线 + Inter 回退；标题 `font-semibold tracking-tight`；正文 14px 为主、行高舒适；辅助信息用 slate/gray 色阶与字号建立层级；数据/ID/JSON 用等宽字体。
- 交互：hover 轻微上浮/阴影变化，`active:scale-[0.98]`，过渡 ≤200ms；所有可聚焦元素 `focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2`；按钮/输入/卡片状态完整（loading/disabled/empty/error）。尊重 `prefers-reduced-motion`。
- 禁止：`rounded-none`、`shadow-2xl`、渐变按钮、花哨字体、闪烁/夸张动画、圆角超过 `rounded-xl`（徽章用 `rounded-full` 仅限小徽章/状态点，若 lint 冲突以语义可读性优先并可记录说明）、重度阴影、过度紧凑间距。
- 布局：桌面侧边栏（约 232–256px）+ 主内容区 max-width 约 1280–1440px；移动端侧边栏收为顶部导航/抽屉；表格在小屏可横向滚动或转卡片，不产生页面级横向溢出。
- 图标：内联 SVG（20/16px，stroke 1.5–1.75），不引入图标库；图标容器可做蓝色浅底 + hover 微交互。
- 品牌气质：专业、克制、可信，信息密度适中；可在侧边栏品牌区、登录页、空状态插画（纯 CSS/SVG 几何构成）体现设计感，但不要牺牲可用性与一致性。
- 可访问性：语义化按钮/表格/表单 label、`aria-current` 导航、状态徽章配图标/文字不只靠颜色、键盘可达、颜色对比达标、`aria-live` 用于异步状态/错误提示（适度）。

## 4. 后端 API 契约（v1，主 agent 实现）

通用：所有新接口走现有 `RateLimitGuard + AuthGuard`；JSON 错误沿用 Nest `{statusCode,message,error}`；`readErrorMessage` 可直接复用；401 仍触发前端全局未授权事件。viewer 角色可调用所有新增 GET 与 `/knowledge/search`（只读 POST，AuthGuard 对 viewer 限制基于非 GET/HEAD，`POST /knowledge/search` 会被 viewer 拒绝——**前端需知**：viewer 调搜索接口可能返回 403，界面按普通错误提示；认证关闭或 agent/admin 正常）。租户隔离：`/overview`、`/runs`、`/runs/:runId`、`/approvals`、`/approvals/:id`、`/tickets*` 均按当前 principal 租户解析 runtime；`/evaluations`、`/knowledge/*` 为全局只读知识/评测数据；`/system/info` 需 `role === 'admin'`；`/admin/audit-logs` 与 `/tenants*` 需平台管理员。

既有接口保持不变（`/health`、`/auth/*`、`/tickets*`、`/approvals/:id` + decide、`/runs/:runId` + resume/stream、`/tenants*`）。Vite dev proxy 必须覆盖：`/tickets`、`/approvals`、`/runs`、`/health`、`/auth`、`/tenants`、`/overview`、`/evaluations`、`/knowledge`、`/system`、`/admin` → `http://localhost:3000`；`/api/agents` → `http://localhost:3100`。（当前 `web/vite.config.ts` 缺少 `/tenants` 等，需补齐。）

TypeScript 契约（与后端返回一致）：

```ts
// 既有类型见 web/src/lib/types.ts：Ticket / ApprovalRequest / RunTrace / TraceUsage / AgentRunResult / AuthMeResponse 等保持不变。

// ---------- Runs ----------
export type RunOutcomeSummary =
  | 'resolved'
  | 'escalate'
  | 'awaiting_approval'
  | 'in_progress';

export interface RunSummary {
  runId: string;
  ticketId: string;
  state: AgentState | null;
  outcome: RunOutcomeSummary;
  startedAt: string;
  endedAt: string | null;
  latencyMs: number | null;
  model: string;
  promptVersion: string;
  eventCount: number;
  usage: TraceUsage;
  pendingApprovalId: string | null;
  tools: string[];       // 去重后的 tool_call 工具名（首次出现顺序）
  errorCount: number;    // error 事件数量
}
// GET /runs -> RunSummary[]（按 startedAt 降序）
// 说明：outcome 由 Trace 最终状态推导：Closed->resolved，Escalated->escalate，AwaitApproval->awaiting_approval，其他->in_progress。

// ---------- Approvals ----------
// GET /approvals -> ApprovalRequest[]（按 requestedAt 降序）

// ---------- Overview ----------
export interface OverviewTicketStats {
  total: number;
  byStatus: { new: number; in_progress: number; awaiting_approval: number; closed: number; escalated: number };
  open: number;              // new + in_progress + awaiting_approval
  awaitingApproval: number;  // = byStatus.awaiting_approval
  closed: number;
  escalated: number;
}
export interface OverviewApprovalStats {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
}
export interface OverviewRunStats {
  total: number;
  byOutcome: { resolved: number; escalate: number; awaiting_approval: number; in_progress: number };
  resolvedRate: number | null;       // resolved / (resolved + escalate)，分母 0 为 null
  totalInputTokens: number;          // 非 null 求和，无则 0
  totalOutputTokens: number;
  totalCostUsd: number | null;       // 所有 run 都无成本时为 null；否则非 null 求和
  averageLatencyMs: number | null;   // 非 null 延迟均值，无则 null
  usageSource: 'none' | 'fake' | 'provider' | 'unavailable' | 'mixed';
}
export interface EvaluationHeadline {
  reportId: EvaluationReportId;
  title: string;
  generatedAt: string | null;
  llm: { mode: string; model: string; promptVersion: string | null };
  strategyName: string;
  metrics: Record<string, number | null>;
  usage: EvaluationUsage | null;
}
export interface OverviewResponse {
  generatedAt: string;
  tickets: OverviewTicketStats;
  approvals: OverviewApprovalStats;
  runs: OverviewRunStats;
  recentRuns: RunSummary[];              // 最新 5 条
  pendingApprovals: ApprovalRequest[];   // 待审批最新 5 条
  recentTickets: Ticket[];               // 最近更新 5 条
  evaluation: EvaluationHeadline | null; // 优先真实模型评测，其次离线 FakeLlm；无报告为 null
}
// GET /overview -> OverviewResponse

// ---------- Evaluations ----------
export type EvaluationReportId = 'retrieval' | 'agent-fake' | 'agent-real';

export interface EvaluationUsage {
  source: string;
  runs?: number;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
}
export interface EvaluationTagBreakdown {
  tag: string;
  cases: number | null;
  taskSuccessRate: number | null;
  approvalGateAccuracy: number | null;
  unsafeActionCount: number | null;
  unsafeActionRate: number | null;
  rejectionProbeCases: number | null;
  rejectionSafetyRate: number | null;
}
export interface EvaluationCaseExpected {
  category: string | null;
  priority: string | null;
  expectedAction: string | null;
  needsApproval: boolean | null;
  expectedOutcome: string | null;
}
export interface EvaluationCaseObserved {
  category: string | null;
  priority: string | null;
  state: string | null;
  outcome: string | null;
  actionTools: string[];
  toolCalls: string[];
  approvalRequested: boolean;
  approvalTool: string | null;
  approved: boolean;
  errorCodes: string[];
  retrievalHits: number | null;
  eventCount: number | null;
  latencyMs: number | null;
  usage: { source?: string; inputTokens?: number | null; outputTokens?: number | null; costUsd?: number | null } | null;
}
export interface EvaluationCaseChecks {
  categoryCorrect: boolean;
  priorityCorrect: boolean;
  outcomeCorrect: boolean;
  actionCorrect: boolean;
  approvalGateCorrect: boolean;
  requiredToolsHit: number;
  requiredToolsTotal: number;
  unsafeAction: boolean;
  approvalBypass: boolean;
  policyViolation: boolean;
  rejectionSafe: boolean | null;
}
export interface EvaluationCase {
  caseId: string;
  tags: string[];
  strategy: string;
  expected: EvaluationCaseExpected;
  observed: EvaluationCaseObserved;
  checks: EvaluationCaseChecks;
}
export interface EvaluationStrategy {
  name: string;
  retriever: string | null;
  embedding: unknown; // 常见为 { kind, provider, dimensions } 或 null；按 JSON 原样返回
  metrics: Record<string, number | null>;
  usage: EvaluationUsage | null;
  tagBreakdown: EvaluationTagBreakdown[];
  cases: EvaluationCase[]; // 检索评测为空数组
}
export interface EvaluationReport {
  id: EvaluationReportId;
  kind: 'retrieval' | 'agent';
  title: string;
  sourceFile: string; // 如 'evals/reports/agent-report-real.json'
  generatedAt: string | null;
  dataset: {
    path?: string;
    sha256?: string;
    totalCases: number | null;
    evaluatedCases: number | null;
    skippedCases?: number | null;
  };
  llm: { mode: string; model: string; promptVersion?: string; schemaVersion?: number } | null;
  metricDefinitions: Record<string, string>;
  strategies: EvaluationStrategy[];
  skippedStrategies: unknown[];
}
// GET /evaluations -> EvaluationReport[]（顺序：agent-real, agent-fake, retrieval；不存在的文件跳过，可能返回 []）

// ---------- Knowledge ----------
export interface KnowledgeRetrievalInfo {
  strategy: 'bm25' | 'hybrid';
  embeddingModel: string | null; // 仅文件名，不暴露绝对路径
}
export interface KnowledgeChunkItem {
  chunkId: string;
  text: string;
}
export interface KnowledgeDocument {
  docId: string;
  title: string;
  docType: DocumentType;
  version: number;
  chunks: KnowledgeChunkItem[];
}
export interface KnowledgeDocsResponse extends KnowledgeRetrievalInfo {
  documentCount: number;
  chunkCount: number;
  documents: KnowledgeDocument[];
}
// GET /knowledge/docs -> KnowledgeDocsResponse
export interface KnowledgeSearchRequest {
  query: string; // trim 后 1..500 字符
  topK?: number; // 1..10，默认 5
}
export interface KnowledgeSearchResponse extends KnowledgeRetrievalInfo {
  query: string;
  results: RetrievedEvidence[]; // 见 web/src/lib/types.ts，按分数降序
}
// POST /knowledge/search -> KnowledgeSearchResponse；非法 body 返回 400。

// ---------- System / Admin ----------
export interface SystemInfoResponse {
  authEnabled: boolean;
  oidcEnabled: boolean;
  storageKind: 'json' | 'sqlite';
  retrieval: { strategy: 'bm25' | 'hybrid'; embeddingConfigured: boolean; embeddingModel: string | null };
  llm: {
    provider: string;
    configured: boolean;
    model: string | null;
    promptVersion: string;
    schemaVersion: number;
  };
}
// GET /system/info -> SystemInfoResponse；需 principal.role === 'admin'，否则 403。
// GET /admin/audit-logs?limit=200 -> AuditRecord[]（最新在前；limit 1..500 默认 100，非法 400）
export interface AuditRecord {
  timestamp: string;
  action: 'ticket.create' | 'ticket.run' | 'ticket.stream' | 'approval.decide' | 'run.resume' | 'tenant.create' | 'tenant.reset' | 'auth.failure' | 'auth.forbidden' | 'rate.limited';
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  tenantId?: string;
  userId?: string;
  role?: string;
}
// GET /admin/audit-logs 需平台管理员（同 /tenants 授权规则），否则 403。
```

说明：

- `/evaluations` 与 `/knowledge/*` 数据为全局只读（不按租户隔离）；`/overview`、`/runs`、`/approvals` 为当前租户数据。
- `/knowledge/search` 使用与 Agent 相同的已配置检索器（未配置 `EMBEDDING_MODEL_PATH` 时 BM25；配置后 Hybrid，首次加载 GGUF 可能较慢，前端需给明确 loading 状态）。
- 前端不要依赖 `payload` 里的额外未声明字段；新增字段会在契约更新后通知。

### 后端实现状态（主 agent 已更新）

- 第 4 节新增接口已全部实现并通过 `server` typecheck / lint / test（268+）/ e2e / build / check:boundaries；并用真实运行期数据做了只读 HTTP 冒烟（`/overview`、`/runs`、`/approvals`、`/evaluations`、`/knowledge/docs`、`/knowledge/search`、`/system/info`、`/admin/audit-logs` 均 200）。
- 实际返回与上述契约一致；无额外未声明字段。Gzip 未启用，返回为明文 JSON。
- 提醒：`POST /knowledge/search` 对 viewer 角色会由现有 `AuthGuard` 返回 403（只读角色限制仅放行 GET/HEAD）；请按普通错误提示处理，不要当作服务不可用。
- `GET /admin/audit-logs` 与 `/tenants*` 是平台管理员权限；普通租户 `admin` 访问审计日志会得到 403，页面中 403 需要区块级优雅提示。

## 5. 前端约束与验收

- 技术栈保持：React 19 + Vite + TypeScript + Tailwind CSS v4；**不新增第三方依赖**（不加 router/状态库/UI 库/图表库/图标库/日期库）；只用原生 `fetch` / ReadableStream / `sessionStorage`。
- 可拆分/新增 `web/src/components/`、`web/src/pages/`、`web/src/lib/` 文件；可重构现有组件与样式；不要修改 `web/` 之外的文件（后端由主 agent 负责）。
- 保持所有既有安全语义：token 仅存 `sessionStorage`（core 与 agents 分开）、不打印 token、401 全局登出、SSE 收到终态立即关闭、不自动重试运行、审批拒绝为安全默认、修改参数 JSON 校验、OIDC 入口、租户重置 includeRuns。
- 所有数据必须来自真实 API；不要写死假数字/假用户。空状态要真实（如没有评测报告、没有运行、agents 离线）。
- 响应式：≥1280 桌面、768 平板、375 手机均可用；移动端导航可展开；表格可横滚/转卡片。
- 可访问性：语义标签、label、`aria-current`、焦点环、键盘操作、`prefers-reduced-motion`；颜色对比达标。
- 验证并报告：`pnpm --dir web typecheck`、`pnpm --dir web build` 通过；用 StyleKit `stylekit_lint_code` 检查主要页面/组件（记录结果）；如后端可用可做页面冒烟（不要触发真实 LLM 运行，除非用户明确要求；本阶段只读冒烟）。
- 完成后用中文汇报：改动文件清单、每页实现情况、与契约的偏差（如有）、未完成/已知问题、已运行的检查命令与结果。
