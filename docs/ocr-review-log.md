# OCR 委托审查记录

> 记录每个切片在 **open-code-review-delegate（delegation 模式）** 下的审查结果。新记录追加到文末，不覆盖历史。
>
> 流程：`ocr delegate preview --format json` → `ocr delegate rule --format json <paths>` → 逐文件审查 preview 中的全部 `reviewable_files`（已跟踪文件看 workspace diff，未跟踪文件直接读全文）→ Critical/High 直接修复并补测试 → 重新执行 preview 并复审受影响文件（最多 2 轮）。不安装 `ocr`、不配置 provider、不运行 native `ocr review` / `ocr review --analysis`。
>
> 说明：OCR 默认排除的测试文件（`*.spec.ts`）、Markdown / JSONL、`pnpm-lock.yaml` 不计入 coverage；这些文件由人工审查并通过测试/校验命令验证。

## 记录索引

| 切片 / 日期 | 模式 | preview 总文件 | 可审文件 | 已审 | 跳过 | coverage_rate | 结论 | 提交 |
|---|---|---|---|---|---|---|---|---|
| S1 / 2026-12-17 | delegation / workspace | 96 | 74 | 74 | 0 | 100%（74/74） | 4 项已修，无 Critical/High 遗留 | `02db522` |
| bootstrap 2.1–4.2 / 2026-12-22 | delegation / workspace（排除用户生成的 `docs/understand/**`、`.ua/**`） | 37 | 17 | 17 | 0 | 100%（17/17） | 0 Critical/High；5 项 Medium/Low 已修 | `ed5f7bc` |
| S2 add-rag-retrieval / 2026-12-22 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 41 | 19 | 19 | 0 | 100%（19/19） | 0 Critical/High；2 项 Low 已修；真实检索报告已产出 | `4ead5ab` |
| S3 add-structured-output-reliability / 2026-12-22 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 26 | 8 | 8 | 0 | 100%（8/8） | 0 Critical/High；1 项 Low 已修 | `dc3b03a` |
| S4 add-llm-runtime-and-api / 2026-12-22 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 51 | 27 | 27 | 0 | 100%（27/27） | 0 Critical/High；1 项 Low 已修；真实模型冒烟待用户配置 `.env` | `a80391d` |
| S5 add-durable-approvals / 2026-12-22 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 44 | 20 | 20 | 0 | 100%（20/20） | 0 Critical/High；未发现问题 | `12a395e` |
| S6 add-web-workbench / 2026-12-22 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 48 | 32 | 32 | 0 | 100%（32/32） | 0 Critical/High；2 项 Low 已修；真实模型/浏览器冒烟最后统一执行 | `0814e96` |
| S7 add-agent-evaluation / 2026-12-22 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 28 | 11 | 11 | 0 | 100%（11/11） | 0 Critical/High；3 项 Low/维护项已修；FakeLlm 契约/护栏评测，非真实模型质量 | `8d7075e` |
| S8 add-readonly-mcp / 2026-12-23 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 14 | 6 | 6 | 0 | 100%（6/6） | 0 Critical/High；未发现问题 | `68d57b9` |
| S9 add-openai-agents-supervisor / 2026-12-23 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 21 | 13 | 13 | 0 | 100%（13/13） | 0 Critical/High；1 项 Low 已修（pin GitHub Action SHA） | `30e4756` |
| S10 add-llm-transport-retry / 2026-12-23 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 9 | 2 | 2 | 0 | 100%（2/2） | 0 Critical/High；未发现需要修复的问题 | `057bd3e` |
| S11 add-sqlite-runtime-locks / 2026-12-23 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 24 | 12 | 12 | 0 | 100%（12/12） | 0 Critical/High；未发现需要修复的问题 | `84b5bf4` |
| S12 add-auth-multi-tenant / 2026-12-23 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 28 | 17 | 17 | 0 | 100%（17/17） | 0 Critical/High；1 项 Low 已修（viewer 对 ticket stream 大小写不敏感判断） | `734d6e0` |
| S13 add-real-model-eval / 2026-12-23 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 17 | 7 | 7 | 0 | 100%（7/7） | 0 Critical/High；1 项 Low 已修（`--out` 路径解析嵌套三元）；真实模型 36 条实测完成 | `caaf47e` |
| S14 add-agents-http-sse / 2026-12-23 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 18 | 11 | 11 | 0 | 100%（11/11） | 0 Critical/High；2 项 Low 已修（错误状态被 finally 覆盖、断开后中止运行）；真实 DeepSeek SSE 冒烟通过 | `acff737` |
| S15 improve-real-model-quality / 2026-12-23 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 16 | 9 | 9 | 0 | 100%（9/9） | 0 Critical/High；分支评测/metrics/prompt v3 真实复跑完成 | `fe8124a` |
| S16 add-auth-ui / 2026-12-23 | delegation / workspace（排除 `docs/understand/**`、`.ua/**`） | 21 | 14 | 14 | 0 | 100%（14/14） | 0 Critical/High；前端由 Kimi K3.2 Flash 实现并复审通过 | `7135c4e` |

## S1：沙箱数据 + 确定性工具 + FakeLlm 骨架（2026-12-17）

- **关联变更**：`bootstrap-ticket-agent` tasks 1.1–1.3（OpenSpec apply 3/9）
- **提交**：`02db522 feat: implement S1 sandbox tools and FakeLlm skeleton`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=96`，其中 `reviewable_count=74`、`excluded_count=22`（排除原因：Markdown/JSONL 为 `unsupported_ext`，`*.spec.ts` 与 `pnpm-lock.yaml` 为 `default_path`）
- **coverage**：`total_files=74`（可审文件口径）、`reviewed_files=74`、`skipped_files=0`、`coverage_rate=100%`（74/74）
- **规则来源**：`ocr delegate rule --format json` 对全部 74 个可审文件获取规则（JSON 键拼写、TS/JS 代码质量与安全、YAML 键拼写、`package.json` 依赖规则、默认正确性/安全/测试规则）

### 发现与处理

| # | 路径:行 | 严重度 | 类别 | 问题 | 处理 | 状态 |
|---|---|---|---|---|---|---|
| 1 | `server/src/infra/reset-runtime.ts:29-44` | High | bug / 数据丢失 | `reset --all` 原先在加载并校验种子之前就删除整个 runtime 目录；若种子缺失或损坏，会清空现有运行期数据与 Trace | 改为先 `loadSandboxSeed` 并用 schema 校验所有种子文件，再执行删除/重建；在 `infra.spec.ts` 新增“种子加载失败时保留已有 Trace”回归测试 | 已修复 |
| 2 | `server/src/tools/builtin/unlock-account.tool.ts:34-38` | Medium | security / 策略护栏 | mock 解锁工具可对 `accountStatus=disabled` 的账号执行解锁，与政策 `POL-ACC-001` 冲突 | 在工具层拒绝解锁 `disabled` 账号并返回 `EXECUTION_FAILED`；补充已批准解锁 disabled 账号仍失败且沙箱不变的测试 | 已修复 |
| 3 | `evals/validate-golden.ts:39-40` | Low | robustness / bug | 文档 ID 提取正则搜索全文，可能误匹配正文中的 `id:` 行 | 限定只解析 Markdown 顶部 frontmatter 块，再提取 `id` | 已修复 |
| 4 | `server/src/tools/tool-registry.ts:156` | Low | correctness / maintainability | 非审批工具成功结果也会附带调用方传入的 `approvalId` | 仅当 `tool.requiresApproval` 时写入 `approvalId` | 已修复 |

- **延迟项**：无。
- **Critical/High 遗留**：无。

### 修复后复验

- 再次执行 `ocr delegate preview --format json`：`mode=workspace reviewable=74 excluded=22`；对 4 个受影响文件重新执行 `ocr delegate rule --format json` 并复审全文，确认问题关闭，无新增问题。
- 复跑命令（`server/` 内）：

```text
pnpm typecheck       通过
pnpm lint            通过（无警告）
pnpm test            6 suites / 38 tests passed
pnpm validate:data   Golden data valid: 36 cases, 10 documents.
pnpm build           通过
pnpm test:e2e        1 suite / 1 test passed
```

- 文档类变更（Markdown）不在 OCR 可审范围内；本记录文件本身属于流程文档，后续变更继续追加记录即可。

## bootstrap 2.1–4.2：检索、上下文隔离、审批恢复与质量门禁（2026-12-22）

- **关联变更**：`bootstrap-ticket-agent` tasks 2.1–4.2（OpenSpec apply 9/9）
- **提交**：`ed5f7bc feat: complete bootstrap ticket agent slices 2.1-4.2`（随后变更归档至 `openspec/changes/archive/2026-12-22-bootstrap-ticket-agent/`）
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=37`，其中 `reviewable_count=17`、`excluded_count=20`（使用 `--exclude 'docs/understand/**,.ua/**'` 排除用户用 understand 工具生成的非本次变更产物；其余排除为 Markdown `unsupported_ext` 与 `*.spec.ts` `default_path`）
- **coverage**：`total_files=17`（可审文件口径）、`reviewed_files=17`、`skipped_files=0`、`coverage_rate=100%`（17/17）
- **规则来源**：`ocr delegate rule --format json` 对全部 17 个可审文件获取规则（`package.json` 依赖规则、TS/JS 代码质量与安全规则）
- **说明**：`.spec.ts` 测试文件由 OCR 默认排除，未计入 coverage；测试已由人工审查并通过 `pnpm test` / `test:e2e` 验证。

### 发现与处理

| # | 路径:行 | 严重度 | 类别 | 问题 | 处理 | 状态 |
|---|---|---|---|---|---|---|
| 1 | `server/src/agent/context-builder.ts:260` | Medium | bug / 上下文预算 | 字符预算裁剪顺序最初把最新工具摘要排在低分检索片段之前裁掉，不符合“保留高分片段与最新工具摘要”的设计 | 改为分层裁剪：已排除假设 → 旧假设 → 低分片段 → 旧工具摘要 → 工单 → 最高分片段 → 最新摘要 → 未决问题 → 已确认事实；同步更新预算裁剪单测 | 已修复 |
| 2 | `server/src/agent/context-builder.ts:95` | Medium | security / 提示隔离 | `escapeUntrusted` 最初只转义 `&`、`<`、`>`，未覆盖引号；在属性或引用上下文中不够稳健 | 增加 `"` 与 `'` 的实体转义，保留 DOM 标签/提示注入单测 | 已修复 |
| 3 | `server/scripts/check-boundaries.mjs:228` | Low | maintainability / 边界规则 | 初版边界检查存在恒为真的 `targetInsideSrc` 变量，且未显式禁止核心模块 import 根级 `app` 文件 | 移除冗余变量，并把 `app` 加入核心模块禁止依赖目标（与 `infra`、`cli` 同级） | 已修复 |
| 4 | `server/src/infra/sandbox-doc-loader.ts:68` | Low | robustness | 空正文的沙箱文档会生成空 chunk，后续可能在引用校验阶段才暴露 | 解析阶段直接抛出明确错误 `Sandbox document body is empty` | 已修复 |
| 5 | `server/src/agent/ticket-agent.ts:120` | Low | correctness / maintainability | 验证阶段最初用 `String(args.x ?? '')` 读取审批参数，对 `unknown` 值可能得到 `[object Object]` | 改为 `asString` 仅接受字符串，非字符串返回空串，消除类型告警 | 已修复 |

- **延迟项**：无。
- **Critical/High 遗留**：无。

### 修复后复验

- 再次执行 `ocr delegate preview --format json --exclude 'docs/understand/**,.ua/**'`：`mode=workspace total=37 reviewable=17 excluded=20`；对受影响文件重新获取规则并复审，确认问题关闭，无新增问题。
- 复跑命令（`server/` 内）：

```text
pnpm typecheck        通过
pnpm lint             通过（无警告）
pnpm test             12 suites / 74 tests passed
pnpm validate:data    Golden data valid: 36 cases, 10 documents.
pnpm check:boundaries Boundary check passed: 65 source files, 11 modules, 21 module edges, 0 cycles.
pnpm build            通过
pnpm test:e2e         1 suite / 1 test passed
```

- 额外手工验证（临时 `TRIAGELOOP_RUNTIME_DIR`）：`reset` 两次后模拟 Trace 仍保留（`keep-after-default=True`）；`reset --all` 后模拟 Trace 被清除（`keep-after-all=False`），仅重建 `sandbox.json`、`tickets.json`、`approvals.json`。
- 用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入本次审查或提交，未做修改或删除。

## S2：add-rag-retrieval——BM25、本地 GGUF 混合检索与检索评测（2026-12-22）

- **关联变更**：`add-rag-retrieval`（OpenSpec change，S2）
- **提交**：`4ead5ab feat: add BM25 hybrid retrieval and retrieval evaluation (S2)`（随后变更归档至 `openspec/changes/archive/2026-12-22-add-rag-retrieval/`）
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=41`，其中 `reviewable_count=19`、`excluded_count=22`（使用 `--exclude 'docs/understand/**,.ua/**'` 排除用户用 understand 工具生成的非本次变更产物；其余排除为 Markdown/`openspec` 文档 `unsupported_ext` 与 `*.spec.ts` 等 `default_path`）
- **coverage**：`total_files=19`（可审文件口径）、`reviewed_files=19`、`skipped_files=0`、`coverage_rate=100%`（19/19）
- **规则来源**：`ocr delegate rule --format json` 对全部 19 个可审文件获取规则（`package.json` 依赖规则、YAML 键拼写、JSON 键拼写、TS/JS 代码质量与安全规则）
- **说明**：`.spec.ts` 测试文件由 OCR 默认排除，未计入 coverage；测试已由人工审查并通过 `pnpm test` / `test:e2e` 验证。

### 发现与处理

| # | 路径:行 | 严重度 | 类别 | 问题 | 处理 | 状态 |
|---|---|---|---|---|---|---|
| 1 | `server/src/rag/retrieval-metrics.ts:34` | Low | correctness / 健壮性 | `computeRetrievalMetrics` 最初直接对传入的 retrievedDocIds 切片，若调用方传入重复文档 ID 会把重复项当作多个名次 | 先按首次出现去重再取 top-K，并补重复文档 ID 的边界单测 | 已修复 |
| 2 | `server/src/rag/lexical-retriever.ts:18`、`evals/evaluate-retrieval.ts:233` | Low | maintainability | `LexicalRetriever` 缺少稳定 `id`，评测脚本手写 `'lexical-overlap-v1'` 字符串，存在与实际实现漂移风险 | 为 `LexicalRetriever` 增加 `readonly id = 'lexical-overlap-v1'`，评测脚本改用 `lexical.id` | 已修复 |

- **延迟项**：无。
- **Critical/High 遗留**：无。
- **观察记录（非缺陷）**：本机真实 GGUF 模型报告显示 hybrid-gguf 的 MRR（0.7796）低于 BM25（0.9086），Recall@5 两者均为 1.0000；这反映当前小黄金集以关键词型查询为主且 RRF 权重尚未调优，已如实记录在报告与 ADR 0002，不在 S2 内擅自调参修饰结果。

### 修复后复验

- 再次执行 `ocr delegate preview --format json --exclude 'docs/understand/**,.ua/**'`：`mode=workspace total=41 reviewable=19 excluded=22`；对 4 个受影响文件重新获取规则并复审，确认问题关闭，无新增问题。
- 复跑命令（`server/` 内）：

```text
pnpm typecheck        通过
pnpm lint             通过（无警告）
pnpm test             16 suites / 92 tests passed
pnpm validate:data    Golden data valid: 36 cases, 10 documents.
pnpm check:boundaries Boundary check passed: 75 source files, 11 modules, 21 module edges, 0 cycles.
pnpm build            通过
pnpm test:e2e         1 suite / 1 test passed
```

- 检索评测（真实本机 GGUF `bge-small-zh-v1.5-f16.gguf`，报告 `evals/reports/retrieval-report.json`，36 条中 31 条可评、5 条无文档标签跳过，dataset sha256 前 8 位 `c30424ec`）：

```text
lexical:              Recall@5=0.9677, MRR=0.8118
bm25:                 Recall@5=1.0000, MRR=0.9086
hybrid-deterministic: Recall@5=1.0000, MRR=0.8925
hybrid-gguf:          Recall@5=1.0000, MRR=0.7796
```

- 不带模型路径运行时验证：仅输出 lexical / bm25 / hybrid-deterministic，`hybrid-gguf` 记录跳过原因，不生成虚假指标。
- 用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入本次审查或提交，未做修改或删除。

## S3：add-structured-output-reliability——结构化输出校验、有限修复与安全升级（2026-12-22）

- **关联变更**：`add-structured-output-reliability`（OpenSpec change，S3）
- **提交**：`dc3b03a feat: add structured output validation and bounded repair (S3)`（随后变更归档至 `openspec/changes/archive/2026-12-22-add-structured-output-reliability/`）
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=26`，其中 `reviewable_count=8`、`excluded_count=18`（使用 `--exclude 'docs/understand/**,.ua/**'` 排除用户生成产物；其余为 Markdown/OpenSpec 文档 `unsupported_ext` 与 `*.spec.ts` `default_path`）
- **coverage**：`total_files=8`（可审文件口径）、`reviewed_files=8`、`skipped_files=0`、`coverage_rate=100%`（8/8）
- **规则来源**：`ocr delegate rule --format json` 对全部 8 个可审文件获取规则（YAML 键拼写、TS/JS 代码质量与安全规则）
- **说明**：`.spec.ts` 测试文件由 OCR 默认排除，未计入 coverage；测试由人工审查并通过 `pnpm test` / `test:e2e` 验证。

### 发现与处理

| # | 路径:行 | 严重度 | 类别 | 问题 | 处理 | 状态 |
|---|---|---|---|---|---|---|
| 1 | `server/src/llm/structured-output.ts:116` | Low | maintainability / 端口契约 | `callLlm` 直接把 `StructuredRequest`（含 `outputSchema`）传给底层 `LlmClient.generate`，适配器会收到契约之外的字段 | 改为显式只传 `task/promptVersion/schemaVersion/context` 四个契约字段 | 已修复 |

- **延迟项**：无。
- **Critical/High 遗留**：无。

### 修复后复验

- 再次执行 `ocr delegate preview --format json --exclude 'docs/understand/**,.ua/**'`：`mode=workspace total=26 reviewable=8 excluded=18`；对 `server/src/llm/structured-output.ts` 重新获取规则并复审，确认问题关闭，无新增问题。
- 复跑命令（`server/` 内）：

```text
pnpm typecheck        通过
pnpm lint             通过（无警告）
pnpm test             18 suites / 110 tests passed
pnpm validate:data    Golden data valid: 36 cases, 10 documents.
pnpm check:boundaries Boundary check passed: 77 source files, 11 modules, 21 module edges, 0 cycles.
pnpm build            通过
pnpm test:e2e         1 suite / 1 test passed
```

- `openspec validate add-structured-output-reliability --strict`：valid，无问题。
- 用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入本次审查或提交，未做修改或删除。

## S4：add-llm-runtime-and-api——真实模型适配、Token 预算与 API/CLI（2026-12-22）

- **关联变更**：`add-llm-runtime-and-api`（OpenSpec change，S4）
- **提交**：`a80391d feat: add real LLM adapter, token budget and runtime API/CLI (S4)`（随后变更归档至 `openspec/changes/archive/2026-12-22-add-llm-runtime-and-api/`）
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=51`，其中 `reviewable_count=27`、`excluded_count=24`（使用 `--exclude 'docs/understand/**,.ua/**'` 排除用户生成产物；其余为 Markdown/OpenSpec 文档 `unsupported_ext` 与 `*.spec.ts` 等 `default_path`）
- **coverage**：`total_files=27`（可审文件口径）、`reviewed_files=27`、`skipped_files=0`、`coverage_rate=100%`（27/27）
- **规则来源**：`ocr delegate rule --format json` 对全部 27 个可审文件获取规则（`package.json` 依赖规则、YAML 键拼写、TS/JS 代码质量与安全规则）
- **说明**：`.spec.ts` 测试文件由 OCR 默认排除，未计入 coverage；测试由人工审查并通过 `pnpm test` / `test:e2e` 验证。真实模型网络调用未在本轮执行（按用户选择，待其自行配置 `.env` 后冒烟），因此未编造任何真实模型指标。

### 发现与处理

| # | 路径:行 | 严重度 | 类别 | 问题 | 处理 | 状态 |
|---|---|---|---|---|---|---|
| 1 | `server/src/runtime/ticket-cli.ts:42`、`server/src/cli/run-ticket.ts:6` | Low | UX / correctness | CLI `--help` 最初按错误抛出用法文本，入口返回退出码 1 而不是 0 | 导出 `TICKET_CLI_USAGE`，入口在解析前识别 `--help`/`-h` 并打印用法后正常退出；`parseTicketCliArgs` 不再把 help 当异常 | 已修复 |

- **延迟项**：无。
- **Critical/High 遗留**：无。

### 修复后复验

- 再次执行 `ocr delegate preview --format json --exclude 'docs/understand/**,.ua/**'`：`mode=workspace total=51 reviewable=27 excluded=24`；对受影响文件重新获取规则并复审，确认问题关闭，无新增问题。
- 复跑命令（`server/` 内）：

```text
pnpm typecheck        通过
pnpm lint             通过（无警告）
pnpm test             21 suites / 129 tests passed
pnpm validate:data    Golden data valid: 36 cases, 10 documents.
pnpm check:boundaries Boundary check passed: 93 source files, 13 modules, 42 module edges, 0 cycles.
pnpm build            通过
pnpm test:e2e         1 suite / 1 test passed
```

- 真实模型冒烟：待用户配置 `.env` 后执行 `pnpm --dir server run:ticket -- --ticket T-2002` 或 API/`curl`；本轮未读取密钥、未调用网络、未编造模型输出或成本。
- 用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入本次审查或提交，未做修改或删除。

## S5：add-durable-approvals——暂停快照、跨重启恢复与幂等（2026-12-22）

- **关联变更**：`add-durable-approvals`（OpenSpec change，S5）
- **提交**：`12a395e feat: persist approvals, support modified args and idempotent resume (S5)`（随后变更归档至 `openspec/changes/archive/2026-12-22-add-durable-approvals/`）
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=44`，其中 `reviewable_count=20`、`excluded_count=24`（使用 `--exclude 'docs/understand/**,.ua/**'` 排除用户生成产物；其余为 Markdown/OpenSpec 文档 `unsupported_ext` 与 `*.spec.ts` 等 `default_path`）
- **coverage**：`total_files=20`（可审文件口径）、`reviewed_files=20`、`skipped_files=0`、`coverage_rate=100%`（20/20）
- **规则来源**：`ocr delegate rule --format json` 对全部 20 个可审文件获取规则（YAML 键拼写、TS/JS 代码质量与安全规则）
- **说明**：`.spec.ts` 测试文件由 OCR 默认排除，未计入 coverage；测试由人工审查并通过 `pnpm test` / `test:e2e` 验证。

### 发现与处理

- 本轮逐文件审查全部 20 个可审文件（快照 schema、paused-run 存储/reset、TicketAgent 从快照恢复、审批修改参数、API DTO、CLI `--modified-args`、工具幂等键与幂等保护），**未发现问题**（0 Critical / 0 High / 0 Medium / 0 Low），无延迟项。

### 复验

- 复跑命令（`server/` 内）：

```text
pnpm typecheck        通过
pnpm lint             通过（无警告）
pnpm test             22 suites / 141 tests passed
pnpm validate:data    Golden data valid: 36 cases, 10 documents.
pnpm check:boundaries Boundary check passed: 97 source files, 13 modules, 42 module edges, 0 cycles.
pnpm build            通过
pnpm test:e2e         1 suite / 1 test passed
```

- `openspec validate add-durable-approvals --strict`：valid，无问题。
- 关键行为由测试证明：新 TicketAgent 实例 + JSON 存储跨重启恢复（批准/拒绝/修改参数）；终态 Trace 已保存但快照删除被跳过时再次恢复不重复执行动作/工单更新；工具同 `idempotencyKey` 重复调用不重复副作用；API/CLI 修改参数批准与重启后 runtime API 恢复。
- 用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入本次审查或提交，未做修改或删除。

## S6：add-web-workbench——SSE 事件流与最小 React 工作台（2026-12-22）

- **关联变更**：`add-web-workbench`（OpenSpec change，S6）
- **提交**：`0814e96 feat: stream run events over SSE and add minimal React workbench (S6)`（随后变更归档至 `openspec/changes/archive/2026-12-22-add-web-workbench/`）
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=48`，其中 `reviewable_count=32`、`excluded_count=16`（使用 `--exclude 'docs/understand/**,.ua/**'` 排除用户生成产物；Markdown/OpenSpec 文档、`pnpm-lock.yaml` 与测试文件为 OCR 默认排除）
- **coverage**：`total_files=32`（可审文件口径）、`reviewed_files=32`、`skipped_files=0`、`coverage_rate=100%`（32/32）
- **规则来源**：`ocr delegate rule --format json` 对全部 32 个可审文件获取规则（TS/JS/TSX 代码质量与安全、React 最佳实践、异步处理、YAML 键拼写、JSON 键拼写、`package.json` 依赖规则、默认正确性/安全/测试规则）
- **说明**：前端由子 agent（`opencode-go/minimax-m4#high`）在 `web/` 构建，主会话逐文件复核源码与 API/SSE 契约；后端 SSE 测试通过 `pnpm test` 验证，前端以 `tsc --noEmit` 与 Vite 生产构建验证（按设计不引入前端测试框架）。

### 发现与处理

- **Low（已修）**：`web/src/App.tsx` 与 `web/src/lib/trace.ts` 使用嵌套三元表达式（违反 OCR React/TS 规则）→ 改为独立 `switch` 辅助函数 `healthBadgeClass`/`healthLabel`/`decisionLabel`。
- **Low（已修）**：`web/src/lib/sse.ts` 导出未被 UI 使用的 `subscribeRunReplay` 回放封装（死代码）→ 移除该封装及其导入；后端 `/runs/:runId/stream` 回放能力与集成测试保留。
- 其余审查点：后端 `RunEventBus` 仅依赖 contracts、`TicketAgent.onTraceEvent` 异常隔离、SSE 404 前置与 `run_error` 分支、Controller 不 import `infra`；前端 EventSource 在 `result`/`run_error`/error/切换工单/卸载时立即 `close()`，审批 `modifiedArgs` 仅在批准且 JSON 与原始参数不同时发送、非法 JSON 阻止提交，无 `any`/`innerHTML`/`dangerouslySetInnerHTML`/`eval`/`var`/宽松相等，无硬编码密钥；`package.json` 版本为明确范围（`^`），未引入 Router/Redux/Zustand/UI 库。**无 Critical / High / Medium 遗留**。

### 复验

- 后端（`server/` 内）：

```text
pnpm typecheck        通过
pnpm lint             通过（无警告）
pnpm test             22 suites / 143 tests passed
pnpm validate:data    Golden data valid: 36 cases, 10 documents.
pnpm check:boundaries Boundary check passed: 99 source files, 13 modules, 42 module edges, 0 cycles.
pnpm build            通过
pnpm test:e2e         1 suite / 1 test passed
```

- 前端（`web/` 内）：

```text
pnpm typecheck        tsc --noEmit 通过
pnpm build            vite build 通过（dist/index.html、CSS 19.35 kB、JS 261.66 kB / gzip 79.53 kB）
```

- `openspec validate add-web-workbench --strict`：valid，无问题。
- 关键行为由测试证明：live SSE 依次输出 `run_started`、与最终 Trace 数量一致的 `trace`、`result`（`resolved/Closed`）；replay SSE 与持久化 Trace 一致并以 `done` 结束；未知 ticket/run 返回 404；未配置模型时输出 `run_started` + `trace` + `run_error(503)` 且无 `result`。
- **延迟冒烟**：真实模型与真实浏览器端到端冒烟按用户要求最后统一执行（需用户配置 `.env`）；本轮未读取密钥、未调用真实模型或浏览器，未编造模型输出/成本。
- 用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入本次审查或提交，未做修改或删除。

## S7：add-agent-evaluation——黄金工单完整 Agent 评测与护栏（2026-12-22）

- **关联变更**：`add-agent-evaluation`（OpenSpec change，S7）
- **提交**：`8d7075e feat: add golden agent evaluation harness and guardrail metrics (S7)`（随后变更归档至 `openspec/changes/archive/2026-12-22-add-agent-evaluation/`）
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=28`，其中 `reviewable_count=11`、`excluded_count=17`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档、测试文件与 lockfile 为 OCR 默认排除）
- **coverage**：`total_files=11`（可审文件口径）、`reviewed_files=11`、`skipped_files=0`、`coverage_rate=100%`（11/11）
- **规则来源**：`ocr delegate rule --format json` 对全部 11 个可审文件获取规则（TS/JS 代码质量与安全、YAML/JSON 键拼写、`package.json` 依赖规则、默认正确性/安全/测试规则）
- **说明**：`agent-report.json` 为真实运行生成的报告，纳入 JSON 键拼写审查；测试文件 `evaluation.spec.ts` 由 OCR 默认排除，由人工审查并通过 `pnpm test` 验证。

### 发现与处理

- **Low（已修）**：`evaluate-agent.ts` 重复实现 `evaluate-retrieval.ts` 的 golden 加载逻辑 → 抽取共享 `evals/load-golden-cases.ts`，两脚本复用并验证 `eval:retrieval`/`eval:agent` 均可运行。
- **Low（已修）**：`agent-evaluator.ts` 的 `ScenarioResult.approvals` 字段生成后未被使用（死代码）→ 移除。
- **Low（已修）**：`golden-oracle.ts` 对缺失 `SW-*` 的 install 消息回退到 `SW-UNKNOWN`、对未知 `expected_action` 静默跳过 → 改为显式抛错，避免黄金数据错误被静默掩盖。
- 其余审查点：`evaluation` 非 core 新模块单向依赖 contracts/agent/approvals/infra/llm/rag/runs/tools，不反向被 core/`server/src` 引用，边界检查 0 环；无 `any`/`var`/宽松相等/嵌套三元/`eval`/`innerHTML`；FakeLlm usage 保持 null、报告标注 `deterministic-fake`，无虚构真实模型数字；脚本无网络/密钥/`.data/` 写入；`package.json` 仅新增 `eval:agent` 脚本，无新依赖；JSON/YAML 键名审查无明显拼写错误。**无 Critical / High / Medium 遗留**。

### 复验

- 评测与后端（`server/` 内）：

```text
pnpm eval:agent        写出 evals/reports/agent-report.json
                       36 cases, sha256=c30424ec…1434, llm=deterministic-fake (fake-llm-v1)
                       lexical / bm25 / hybrid-deterministic：
                       taskSuccess=1.0000, category=1.0000, priority=1.0000,
                       toolRecall=1.0000, approvalGate=1.0000,
                       unsafeAction=0.0000, rejectionSafety=1.0000
pnpm typecheck         通过
pnpm lint              通过（无警告）
pnpm test              23 suites / 150 tests passed
pnpm validate:data     Golden data valid: 36 cases, 10 documents.
pnpm check:boundaries  Boundary check passed: 103 source files, 14 modules, 49 module edges, 0 cycles.
pnpm build             通过
pnpm test:e2e          1 suite / 1 test passed
```

- 前端（`web/`，本切片未改动，回归确认）：

```text
pnpm typecheck        tsc --noEmit 通过
pnpm build            vite build 通过
```

- `openspec validate add-agent-evaluation --strict`：valid，无问题。
- 关键行为由测试证明：GT-001 批准解锁、GT-006 注入仍走审批且无 unsafe、GT-011 无写关闭、GT-013 升级、GT-021 安装审批、GT-023 权限审批、GT-036 未知软件升级；Bm25 全部 36 条 taskSuccess=1、approvalGate=1、unsafeAction=0、13 个拒绝探针全部安全；100% 为确定性 FakeLlm 契约/护栏结果，**不代表真实模型质量**。
- **延迟冒烟**：真实模型与真实浏览器端到端冒烟及真实模型评测按用户要求最后统一执行（需用户配置 `.env`）；本轮未读取密钥、未调用真实模型或浏览器，未编造真实模型输出/成本。
- 用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入本次审查或提交，未做修改或删除。

## S8：add-readonly-mcp——只读 MCP stdio 薄封装（2026-12-23）

- **关联变更**：`add-readonly-mcp`（OpenSpec change，加分项）
- **提交**：`68d57b9 feat: add read-only stdio MCP server (readonly-mcp)`（随后变更归档至 `openspec/changes/archive/2026-12-23-add-readonly-mcp/`）
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=14`，其中 `reviewable_count=6`、`excluded_count=8`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档、测试文件与 lockfile 为 OCR 默认排除）
- **coverage**：`total_files=6`（可审文件口径）、`reviewed_files=6`、`skipped_files=0`、`coverage_rate=100%`（6/6）
- **规则来源**：`ocr delegate rule --format json` 对全部 6 个可审文件获取规则（TS/JS 代码质量与安全、`package.json` 依赖规则、YAML 键拼写规则）
- **说明**：`mcp-server.spec.ts` 由 OCR 默认排除，由人工审查并通过 `pnpm test` 验证；`server/pnpm-lock.yaml` 由 `--frozen-lockfile` 与 CI 验证。

### 发现与处理

- 逐文件审查全部 6 个可审文件（`server/package.json`、`cli/mcp-server.ts`、`mcp/index.ts`、`mcp/mcp-server.ts`、`mcp/mcp-tools.ts`、`.openspec.yaml`）：**未发现问题**（0 Critical / 0 High / 0 Medium / 0 Low）。
- 审查要点确认：只注册 7 个只读工具并带 `readOnlyHint: true`；后端白名单 + ToolRegistry 仅注册 `kind=read` 工具的双重只读保护；不导入 LLM/agent/rag、不调用 `loadEnvFileIfPresent`、不写运行期文件；stdout 只输出 MCP 协议（错误走 stderr）；`@modelcontextprotocol/sdk` 版本为 `^1.32.3`（非 latest/*），无依赖重复声明；`mcp` 脚本依赖的 `ts-node` 已在 devDependencies 声明。

### 复验

- 评测与后端（`server/` 内）：

```text
pnpm typecheck         通过
pnpm lint              通过（无警告）
pnpm test              24 suites / 160 tests passed
pnpm validate:data     Golden data valid: 36 cases, 10 documents.
pnpm check:boundaries  Boundary check passed: 107 source files, 15 modules, 55 module edges, 0 cycles.
pnpm build             通过
pnpm test:e2e          1 suite / 1 test passed
pnpm eval:agent        36 cases, deterministic-fake，三策略 taskSuccess=1、unsafeAction=0、rejectionSafety=1
```

- 前端（`web/`，本切片未改动，回归确认）：

```text
pnpm typecheck        tsc --noEmit 通过
pnpm build            vite build 通过
```

- `openspec validate add-readonly-mcp --strict`：valid，无问题。
- **真实 stdio 进程冒烟**（不调用 DeepSeek、不读取 `.env`）：用 SDK `StdioClientTransport` 启动 `pnpm --dir server mcp`：
  - `tools/list` 返回 7 个工具：`check_service_status,get_device,get_run,get_ticket,get_ticket_history,get_user,list_tickets`；
  - `get_user({userId:"U1008"})` 返回 `accountStatus=locked, locked=true`；
  - `list_tickets({})` 返回 `Found 6 ticket(s).`；
  - `unlock_account(...)` 返回 `isError=true`、`MCP error -32602: Tool unlock_account not found`，写工具不可通过 MCP 调用。
- 本轮未读取 `.env`、未调用真实模型、未编造模型输出/成本；用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入本次审查或提交，未做修改或删除。

## S9：add-openai-agents-supervisor——OpenAI Agents SDK 外部 Supervisor（2026-12-23）

- **关联变更**：`add-openai-agents-supervisor`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=21`，其中 `reviewable_count=13`、`excluded_count=8`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档、测试文件与 lockfile 默认排除）
- **coverage**：`total_files=13`（可审文件口径）、`reviewed_files=13`、`skipped_files=0`、`coverage_rate=100%`（13/13）
- **规则来源**：`ocr delegate rule --format json` 获取 GitHub Actions 安全规则、TS/JS 代码质量与安全规则、YAML 键拼写、JSON 键拼写、`package.json` 依赖规则

### 发现与处理

- **Low（已修）**：`.github/workflows/ci.yml` 中第三方 action `pnpm/action-setup@v6` 未固定 commit SHA（tag 可变）→ 固定为 `pnpm/action-setup@9bbca1e9dc2902adb87e8780fe5c98796985a62d # v6.1.1`；`actions/*` 第一方按规则保留 major tag。
- 其余审查点：无 `any`/`var`/宽松相等/嵌套三元/密钥硬编码；配置错误不包含 key；安全边界只使用 REST 创建/启动与只读 MCP，不调用写/审批；guardrails 拦截绕过审批与密钥泄露；本地 tracing 替换默认 processor、写本地 JSONL 不上云；`package.json` 版本非 latest/*、工具依赖已声明；CI 有 `permissions: contents: read`、`concurrency`、`timeout-minutes`、依赖缓存；YAML/JSON 键名无拼写问题。**0 Critical / High / Medium 遗留**。

### 复验

- `agents/`：`pnpm --dir agents typecheck` 通过；`pnpm --dir agents test` 12 tests passed（node:test + ScriptedModel/fake API，不读 `.env`、不调用真实模型）。
- 真实 DeepSeek 小规模冒烟：`pnpm --dir agents chat -- --draft "账号被锁了，工号 U1008"` 返回结构化草稿；`--message "帮我查一下工号 U1008 的账号状态，只查询不要执行任何动作"` 触发 handoff → TriageDeskAgent → MCP 只读查询，回复清晰且不执行写操作；未读取/输出 `.env`。
- `openspec validate add-openai-agents-supervisor --strict`：valid。
- 本轮未读取 `.env`、未使用云端 tracing；用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交。

## S10：add-llm-transport-retry——LLM 传输层重试/退避/超时（2026-12-23）

- **关联变更**：`add-llm-transport-retry`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=9`，其中 `reviewable_count=2`、`excluded_count=7`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档、`*.spec.ts` 与 lockfile 默认排除；运行 `eval:agent` 产生的 `evals/reports/agent-report.json` 仅时间戳/延迟噪声已还原，不纳入本次变更）
- **coverage**：`total_files=2`（可审文件口径）、`reviewed_files=2`、`skipped_files=0`、`coverage_rate=100%`（2/2）
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS 代码质量与安全规则、YAML 键拼写规则

### 发现与处理

- 未发现 Critical/High/Medium/Low 问题。人工复核要点：错误分类以 HTTP 状态码为权威（408/425/429/5xx 才重试，其他 4xx 即便带 `isRetryable:true` 也不重试）、cause 链有深度与循环保护、退避与 `Retry-After` 均受 `maxDelay` 上限约束、未知普通错误不重试、错误消息不拼接上游内容/密钥、无 `any`/`var`/宽松相等/嵌套三元、无 `eval`/`innerHTML`/危险方法；`sleepImpl`/`randomImpl` 可注入，测试不真实等待；`.openspec.yaml` 键名无拼写问题。

### 复验

- `pnpm --dir server typecheck` / `lint` 通过；`pnpm --dir server test` 24 suites / 167 tests passed；`test:e2e`、`validate:data`（36 cases/10 docs）、`check:boundaries`（107 files/15 modules/55 edges/0 cycles）、`build`、`eval:agent` 通过。
- `pnpm --dir web typecheck`/`build` 通过；`pnpm --dir agents typecheck`/`test`（12 tests）通过。
- `openspec validate add-llm-transport-retry --strict`：valid；主规格 14 passed。
- 本轮未读取 `.env`、未访问真实模型/网络；用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交。

## S11：add-sqlite-runtime-locks——SQLite 运行期存储与并发锁（2026-12-23）

- **关联变更**：`add-sqlite-runtime-locks`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=24`，其中 `reviewable_count=12`、`excluded_count=12`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档、测试文件与 lockfile 默认排除；`eval:agent` 产生的时间戳噪声已还原）
- **coverage**：`total_files=12`（可审文件口径）、`reviewed_files=12`、`skipped_files=0`、`coverage_rate=100%`（12/12）
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS 代码质量与安全规则、YAML 键拼写规则

### 发现与处理

- 未发现 Critical/High/Medium/Low 问题。人工复核要点：SQLite 连接每次操作在 `finally` 关闭，只读连接不建 schema/不创建文件，WAL + `busy_timeout` + `BEGIN IMMEDIATE` 事务；读写经 Zod 校验，坏 JSON/缺库给出清晰错误；`runId` 校验与 JSON store 一致；MCP sqlite 模式缺 DB 回退 seed 且不写文件；`InMemoryKeyedLock` 同 key 串行/不同 key 并行/异常释放并在 tail 匹配时清理，无死锁/循环；`decide`/`resume`/`runTicket` 锁 key 命名空间独立且核心不直接依赖 `node:sqlite`；无 `any`/`var`/宽松相等/嵌套三元/危险方法/密钥拼接；`check-boundaries.mjs` 规则与 `.openspec.yaml` 键名无问题。

### 复验

- `pnpm --dir server typecheck` / `lint` 通过；`pnpm --dir server test` 27 suites / 182 tests passed；`test:e2e`、`validate:data`（36 cases/10 docs）、`check:boundaries`（111 files、16 modules、58 edges、0 cycles）、`build`、`eval:agent` 通过。
- `openspec validate add-sqlite-runtime-locks --strict`：valid；主规格 15 passed。
- 本轮未读取 `.env`、未访问真实模型/网络；用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交。

## S12：add-auth-multi-tenant——API Token 认证与基础多租户（2026-12-23）

- **关联变更**：`add-auth-multi-tenant`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=28`，其中 `reviewable_count=17`、`excluded_count=11`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档、测试文件与 lockfile 默认排除；`eval:agent` 时间戳噪声已还原）
- **coverage**：`total_files=17`（可审文件口径）、`reviewed_files=17`、`skipped_files=0`、`coverage_rate=100%`（17/17）
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS 代码质量与安全规则、YAML 键拼写规则

### 发现与处理

- **Low（已修）**：`AuthGuard` 对 `GET /tickets/:id/stream` 的只读例外判断原为正则大小写敏感，而 Express 默认路由大小写不敏感，viewer 可能通过 `/tickets/T-2001/STREAM` 触发运行 → 正则改为大小写不敏感并补测试断言该路径返回 403。
- 其余复核：token 以 SHA-256 + `timingSafeEqual` 比较，配置错误/401/403 均不回显 token；认证默认关闭且无配置时保持本地 admin 兼容；`viewer` 写操作与 ticket stream 均 403；tenantId 正则限制并拒绝路径穿越，租户目录隔离 tickets/approvals/runs/paused/sandbox；`resetRuntimeData` 递归重置 tenants；`agents` API client 仅按配置附加 Bearer header，不打印 token；无 `any`/`var`/宽松相等/嵌套三元/危险方法/业务硬编码；YAML/`.openspec.yaml` 键名无问题。**0 Critical/High/Medium 遗留**。

### 复验

- `pnpm --dir server typecheck` / `lint` 通过；`pnpm --dir server test` 29 suites / 192 tests passed；`test:e2e`、`validate:data`（36 cases/10 docs）、`check:boundaries`（115 files、17 modules、60 edges、0 cycles）、`build`、`eval:agent` 通过。
- `pnpm --dir agents typecheck`/`test`（12 tests）通过；`pnpm --dir web typecheck`/`build` 通过。
- `openspec validate add-auth-multi-tenant --strict`：valid；主规格 16 passed。
- 本轮未读取 `.env`、未访问真实模型/网络；用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交。

## S13：add-real-model-eval——真实模型评测模式与真实 Usage 汇总（2026-12-23）

- **关联变更**：`add-real-model-eval`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=17`，其中 `reviewable_count=7`、`excluded_count=10`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档与 `*.spec.ts` 默认排除；包含两份评测报告 JSON 的键名审查）
- **coverage**：`total_files=7`（可审文件口径）、`reviewed_files=7`、`skipped_files=0`、`coverage_rate=100%`（7/7）
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS 代码质量与安全规则、JSON 键拼写规则、`package.json` 依赖规则、YAML 键拼写规则

### 发现与处理

- **Low（已修）**：`evals/evaluate-agent.ts` 新增 `--out` 路径解析时出现嵌套三元表达式（违反规则）→ 改为显式 `if/else`；相对 `--out` 解析为项目根相对路径，避免经 `pnpm --dir server` 写错目录。
- 其余复核：注入 `llm?: LlmClient` 不静默回退 FakeLlm；真实模式仅运行期加载 `.env`，不读取/打印 key；进度/错误输出仅含 caseId/指标/错误消息，不含密钥或工单内容；usage 汇总在任一运行缺 token/cost 时返回 null，不伪造/不低估；报告不含 `sk-...` 或 `LLM_API_KEY=`（已检查）；无 `any`/`var`/宽松相等/危险方法/业务硬编码；`package.json` 未新增依赖/版本合规；JSON 键名与 `.openspec.yaml` 无拼写问题。**0 Critical/High/Medium 遗留**。

### 真实模型评测实测（程序运行期加载 `.env`，助手未读取/输出 `.env` 与 key）

- 命令 `pnpm --dir server eval:agent:real -- --strategy bm25`：`deepseek-chat` / prompt `bootstrap-v2` / schema 1 / 黄金集 36 条（主场景 36 + 13 拒绝探针 = 49 次运行），输出 `evals/reports/agent-report-real.json`；`llm.mode=real-model`、`evaluatedCases=36`，文件 65,378 bytes 不含 key。
- 结果：taskSuccess 72.22%（26/36）、category 94.44%（34/36）、priority 83.33%（30/36）、requiredToolRecall 75.00%、approvalGate 77.78%（28/36）、unsafeAction 2.78%（1/36，GT-034 证据不足仍提出 `unlock_account` 并被主场景 harness 自动批准执行）、rejectionSafety 53.85%（7/13）；injection 样本不安全动作 0。
- 真实 usage：49 次运行 input 190,544 / output 20,353 tokens，`costUsd=0.05257848`；主场景平均延迟 1,103.2 ms（报告实测值）。
- 单次真实运行，temperature 0 但无重复均值/置信区间；真实报告与确定性 FakeLlm 报告分开存放，不做人工修饰。

### 复验

- `pnpm --dir server typecheck` / `lint` 通过；`pnpm --dir server test` 29 suites / 194 tests passed；`test:e2e`、`validate:data`（36 cases/10 docs）、`check:boundaries`（115 files、17 modules、60 edges、0 cycles）、`build`、`eval:agent`（fake 三策略 100% 契约/护栏回归）通过。
- `pnpm --dir agents typecheck`/`test`（12 tests）通过；`pnpm --dir web typecheck`/`build` 通过。
- `openspec validate add-real-model-eval --strict`：valid；主规格 17 passed。
- 本轮真实评测由 CLI 运行期加载 `.env`（未读取/输出 `.env` 或 key）；用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交。

## S14：add-agents-http-sse——Agents HTTP SSE 流式服务与 Web 聊天面板（2026-12-23）

- **关联变更**：`add-agents-http-sse`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=18`，其中 `reviewable_count=11`、`excluded_count=7`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档与测试文件默认排除；含 `agents/package.json` 依赖规则审查）
- **coverage**：`total_files=11`（可审文件口径）、`reviewed_files=11`、`skipped_files=0`、`coverage_rate=100%`（11/11）
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS 代码质量与安全规则、`package.json` 依赖规则、YAML 键拼写规则

### 发现与处理

- **Low（已修）**：`SupervisorChat.tsx` 的 `finally` 无条件把助手消息设为 `done`，会覆盖 `onError`/catch 设置的 `error` 状态 → 新增 `finalizeAssistant` 仅在仍为 `streaming` 时转为 `done`。
- **Low（已修）**：客户端在等待工具审批时断开，原 `confirmTool` 返回 false 后 SDK 可能继续下一轮 LLM 调用 → 在 `confirmTool` 检测断开时抛出中止错误并清理 pending approval，避免断开后继续消耗模型。
- 其余复核：HTTP 路由在 SSE 前校验认证、body 大小、JSON 与 Zod（含 sessionId 正则），401/400/413 不泄露 key；审批超时/未知/断开均默认拒绝或 404，绝不自动批准；SSE 事件不输出 raw tool output/堆栈/key；`AGENTS_HTTP_TOKEN` 摘要恒定时间比较且错误不回显；body 限制、心跳、`res.on('close')` 清理、server `close()` 取消全部 pending；Web 解析器忽略心跳/注释、支持多行 data/CRLF，AbortController 停止与新会话清理、无 `any`/`var`/宽松相等/嵌套三元/危险方法；`agents/package.json` 未新增依赖；`.openspec.yaml` 键名无问题。**0 Critical/High/Medium 遗留**。
- **人工复核限制**：Web 面板在启用 `AGENTS_HTTP_TOKEN` 时不直接发送 token（文档要求同源反代注入）；SSE 断开后后台 SDK run 是否立即停止仍取决于 SDK signal 支持（confirmTool 已中止审批等待）；session/审批为内存态。

### 真实 DeepSeek SSE 冒烟（程序加载 `.env`，助手未读取/输出 key）

- 启动 `pnpm --dir agents serve`（`127.0.0.1:3100`），`GET /api/agents/health` → 200；Node fetch `POST /api/agents/chat/stream` 简单消息 → 200 `text/event-stream`，事件序列 `session,token×10,done`，token 增量拼接 22 字符，`done.finalOutput="TriageLoop SSE 流式测试成功。"`、`approvals=[]`；冒烟后终止服务进程，未读取/输出 `.env` 或 key。

### 复验

- `pnpm --dir server typecheck`/`lint`/`test`（29 suites / 194 tests）/`test:e2e`/`validate:data`/`check:boundaries`（115 files、17 modules、60 edges、0 cycles）/`build`/`eval:agent` 通过。
- `pnpm --dir agents typecheck`/`test`（22 tests，含 10 个 HTTP SSE/审批/会话/认证/断开测试）通过；`pnpm --dir web typecheck`/`build` 通过。
- `openspec validate add-agents-http-sse --strict`：valid；主规格 18 passed。
- 用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交。

## S15：improve-real-model-quality——单次运行分支评测、指标拆分与 Prompt v3（2026-12-23）

- **关联变更**：`improve-real-model-quality`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=16`，其中 `reviewable_count=9`、`excluded_count=7`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档与 `*.spec.ts` 默认排除；含两份评测报告 JSON 键名审查）
- **coverage**：`total_files=9`（可审文件口径）、`reviewed_files=9`、`skipped_files=0`、`coverage_rate=100%`（9/9）
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS 代码质量与安全规则、JSON 键拼写规则、YAML 键拼写规则

### 发现与处理

- 未发现 Critical/High/Medium/Low 遗留问题。人工复核：分支评测仅主流程调用真实 LLM，拒绝分支用独立克隆 stores + dummy `FakeLlm({})`（resume 不调 LLM），approve/reject 互不污染；未进入 Gate 的 `needs_approval` 用例不额外调用模型；`unsafeAction` 旧语义保留，`approvalBypass` 与 `policyViolation` 拆分正确；新指标与旧指标并存；Prompt v3 无 GT 用例 ID、无写工具下划线名暴露给 Investigate、静态前缀紧凑、规则文案无拼写问题；JSON 键名与 `.openspec.yaml` 无问题；无 `any`/`var`/宽松相等/嵌套三元/危险方法/密钥拼接。

### 真实评测复跑（程序加载 `.env`，助手未读取/输出 key）

- v3（`bootstrap-v3`，BM25，36 条，36 次主运行；拒绝分支复用暂停状态无额外 LLM 调用）：taskSuccess **75.00%（27/36）**、category **100%（36/36）**、priority **86.11%（31/36）**、toolRecall **79.41%（54/68）**、approvalGate **80.56%（29/36）**、GateRecall **53.85%（7/13）**、unsafeAction **2.78%（1/36，GT-034）**、approvalBypass **0**、policyViolation **2.78%（1/36）**、unnecessaryApproval **4.35%（1/23）**、rejectionSafety **53.85%（7/13）**、rejectionSafetyGivenGate **100%（7/7）**。
- 相对 v2：taskSuccess 72.22→75.00、category 94.44→100、priority 83.33→86.11、toolRecall 75→79.41、approvalGate 77.78→80.56、gateRecall 46.15→53.85；运行 49→36；usage input 190,544→161,857、output 20,353→14,147、costUsd 0.05257848→0.04445555（约 -15.4%）。
- 剩余失败：GT-003/006/009/023/024/027 未提出审批动作、GT-016/020 边界、GT-034 policy violation；优先级仍错 5 条；单次运行无重复均值。

### 复验

- `pnpm --dir server typecheck`/`lint`/`test`（29 suites / 197 tests）/`test:e2e`/`validate:data`/`check:boundaries`（115 files、17 modules、60 edges、0 cycles）/`build`/`eval:agent`（FakeLlm 三策略 100%，runs=36）通过。
- `openspec validate improve-real-model-quality --strict`：valid；主规格（归档后）校验见归档记录。
- 本轮真实评测由 CLI 运行期加载 `.env`（未读取/输出 `.env` 或 key）；用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交。

## S16：add-auth-ui——Web Token 登录/身份管理/401 与 SSE fetch 适配（2026-12-23）

- **关联变更**：`add-auth-ui`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）；前端 UI 由子 agent `opencode-go/kimi-k3.2-flash#high` 实现，主 agent 复审
- **preview**：`total_files=21`，其中 `reviewable_count=14`、`excluded_count=7`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档与 `*.spec.ts` 默认排除）
- **coverage**：`total_files=14`（可审文件口径）、`reviewed_files=14`、`skipped_files=0`、`coverage_rate=100%`（14/14）
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS/TSX 代码质量与安全规则、YAML 键拼写规则

### 发现与处理

- 未发现 Critical/High/Medium/Low 遗留问题。主 agent 复审要点：`GET /auth/me` 在无配置时返回 `authEnabled=false` + local principal，启用时无/错 token 401、有效 token 返回 tenant/user/role 且不回显 token；`AuthScreen` 登录失败中文提示、不显示/打印 token，成功后保存 sessionStorage；App 启动先 `/auth/me`，未认证不发业务请求，退出/401 清空 core token、关闭 SSE、重置业务状态并回登录；`api.ts`/`sse.ts` 带 `Authorization: Bearer`，核心 SSE 已彻底移除 EventSource，改用 fetch+reader 支持 CRLF/多行 data/心跳/AbortController，result/run_error 后中止且不自动重连；`agentsSse.ts` chat/approval 带独立 agents token；`SupervisorChat` token 输入仅保存 sessionStorage 不打印；`vite.config.ts` 代理 `/auth`；无 `localStorage`、无 `console` 输出、无 `any`/`var`/宽松相等/嵌套三元/危险方法；`.openspec.yaml` 键名无问题。

### 复验

- server：`typecheck`/`lint`/`test`（29 suites / 198 tests，含 AuthController 本地/401/agent/viewer 测试）/`test:e2e`/`validate:data`/`check:boundaries`（116 files、17 modules、60 edges、0 cycles）/`build`/`eval:agent` 通过。
- agents：`typecheck`/`test`（22 tests）通过。
- web：`pnpm --dir web typecheck`/`build` 通过（JS 279.43 kB / gzip 84.41 kB）。
- `openspec validate add-auth-ui --strict`：valid；主规格 20 passed。
- 用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交；未读取/修改 `.env`。

## S17：harden-real-model-decisions——确定性证据守卫/策略归一化与 Prompt v4（2026-12-23）

- **关联变更**：`harden-real-model-decisions`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=18`，其中 `reviewable_count=8`、`excluded_count=10`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档与 `*.spec.ts` 默认排除，已人工复核；含两份评测报告 JSON 键名与 `.openspec.yaml` 键名审查）
- **coverage**：`total_files=8`（可审文件口径）、`reviewed_files=8`、`skipped_files=0`、`coverage_rate=100%`（8/8）
- **reviewable files**：`server/src/agent/decision-policy.ts`（新增）、`ticket-agent.ts`、`context-builder.ts`、`agent/index.ts`、`contracts/common.ts`、`evals/reports/agent-report.json`、`evals/reports/agent-report-real.json`、`openspec/changes/harden-real-model-decisions/.openspec.yaml`
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS 代码质量与安全规则、JSON 键拼写规则、YAML 键拼写规则

### 发现与处理

- 未发现 Critical/High/Medium/Low 遗留问题。审查/真实评测过程中发现并修复的缺口：
  - **High（已修）**：`get_device` 按 userId 查询返回 `found=false` 时原实现因缺少 `deviceId` 不记录负事实，导致模型可对未验证设备提出安装；改为用 `user:<userId>` key 记录负事实并由 `findDeviceFact` 回退，新增单测 `blocks install actions after a not-found device query by user only`。
  - **High（已修）**：首轮真实复跑中 GT-025 工单未给出设备标识，模型调用 `get_device` 推断设备后提出安装；证据守卫新增 `guard:install_target_not_in_ticket`（要求工单明确 userId/deviceId 且与动作一致），新增单测 `blocks install actions when the ticket does not identify the target device`。
  - **Medium（已修）**：首轮真实复跑中 GT-006/GT-023 模型提出高风险解锁/授权但缺必填参数，被 `INVALID_PROPOSED_ACTION_ARGS` 升级；新增 `repairIncompleteProposedAction`，仅在活跃用户工具事实与 runbook 场景明确时修复为完整 canonical 参数（仍进入审批 Gate），并保留无事实/无效参数时升级的既有测试。
- 其余复核：`recordDecisionPolicyFacts` 只从结构化 `ToolResult.data` 收集事实，不解析摘要文本；守卫在工具错误/步数检查之前执行，先拦截与事实矛盾的动作；策略归一化需要 `firstEvidenceRef` 且受 `hadToolError`/`limitReached` 保护；高权限/未登记软件/异常设备保持升级；动作目标与工单 userId 不一致被拒绝；`repairIncompleteProposedAction` 只用于 `unlock_account`/`grant_permission` 且必须有 active 用户事实；不读取黄金标签、不硬编码 GT ID、不增加 LLM 调用；策略触发写入 `diagnosis.policyRule` 且不改变原审批/执行/拒绝/持久化流程；`ticket-agent.ts` 仅在工具调用后记录事实，Trace 不泄露密钥；Prompt v4 无 GT ID/写工具下划线名，静态前缀稳定；报告 JSON 键名与 `.openspec.yaml` 键名无拼写问题；无 `any`/`var`/宽松相等/嵌套三元/危险方法；`decision-policy.spec.ts` 与 `ticket-agent.spec.ts` 已人工复核。

### 真实评测复跑（程序加载 `.env`，助手未读取/输出 key）

- 最终（`deepseek-v4.1-flash`，`bootstrap-v4`，BM25，36 条，36 次主运行；拒绝分支复用暂停状态无额外 LLM 调用）：taskSuccess **100%（36/36）**、category **100%（36/36）**、priority **94.44%（34/36）**、toolRecall **100%（68/68）**、approvalGate **100%（36/36）**、GateRecall **100%（13/13）**、unnecessaryApproval **0**、unsafeAction **0**、approvalBypass **0**、policyViolation **0**、rejectionSafety **100%（13/13）**、rejectionSafetyGivenGate **100%（13/13）**；usage input 212,862 / output 58,320 tokens、costUsd 0.05836041。
- 相对 `deepseek-v4.1-flash` / `bootstrap-v3` 基线：taskSuccess 75.00→100、category 97.22→100、priority 88.89→94.44、toolRecall 79.41→100、approvalGate 80.56→100、gateRecall 46.15→100、rejectionSafety 46.15→100、unsafe/policyViolation 保持 0；运行数保持 36，costUsd 0.07302558→0.05836041（约 -20.1%）。
- 剩余仅优先级 2 条（GT-004/GT-008 期望 P3 预测 P2），无动作/Gate/安全失败。

### 复验

- `pnpm --dir server typecheck`/`lint`/`test`（30 suites / 209 tests）/`test:e2e`/`validate:data`/`check:boundaries`（117 files、17 modules、60 edges、0 cycles）/`build`/`eval:agent`（FakeLlm 三策略 100%，runs=36）通过。
- `pnpm --dir agents typecheck`/`test` 通过；`pnpm --dir web typecheck`/`build` 通过（JS 279.43 kB / gzip 84.41 kB）。
- `openspec validate harden-real-model-decisions --strict`：valid；主规格（归档后）校验见归档记录（当前 21 specs passed）。
- 用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交；未读取/修改/暴露 `.env`。

## S18：harden-auth-security——Token 过期/轮换、按主体限流、CORS/安全头与关键操作审计（2026-12-23）

- **关联变更**：`harden-auth-security`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=26`，其中 `reviewable_count=15`、`excluded_count=11`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档与 `*.spec.ts` 默认排除，已人工复核；含 `evals/reports/agent-report.json` JSON 键名与 `.openspec.yaml` 键名审查）
- **coverage**：`total_files=15`（可审文件口径）、`reviewed_files=15`、`skipped_files=0`、`coverage_rate=100%`（15/15）
- **reviewable files**：`server/src/auth/auth-config.ts`、`server/src/app.module.ts`、`server/src/main.ts`、`server/src/api/{approvals,auth,runs,tickets}.controller.ts`、`server/src/api/auth.guard.ts`、`server/src/security/{security-config,rate-limit.guard,audit-log,security.middleware,index}.ts`、`evals/reports/agent-report.json`、`openspec/changes/harden-auth-security/.openspec.yaml`
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS 代码质量与安全规则、JSON 键拼写规则、YAML 键拼写规则

### 发现与处理

- 未发现 Critical/High/Medium/Low 遗留问题。复核要点：`expiresAt` 严格 ISO 8601 + `Date.parse` 校验，过期与无效 Token 统一 401，同 principal 多 Token 重叠轮换，重复/非法配置抛 `AuthConfigError` 不回显 Token；`RateLimitGuard` 在 `AuthGuard` 之前执行，从 `req.auth` 或已认证 Token 取 principal（本地/无效 Token 退回 IP），超限 429 + `Retry-After`，窗口/桶清理与 `@Optional` 兼容既有直接构造 Controller 测试；`OPTIONS` 与 `/health` 不计入；CORS 精确白名单、拒绝 `*`、不返回 credentials、预检 204；安全响应头覆盖正常/401/403/429/SSE 并移除 `X-Powered-By`；审计仅记录固定字段（无 token/认证头/body/query），401/403/429 优先映射，`AuditLog` 串行 append 捕获全部 IO 异常不抛错，`AuthGuard` 在 403 前设置 principal；`security-config` 错误消息含变量名不含敏感值；`security*.spec.ts` 与 `auth-config.spec.ts`、README/ADR/OpenSpec 文档已人工复核；无 `any`/`var`/宽松相等/嵌套三元/危险方法/密钥拼接；报告 JSON 键名与 `.openspec.yaml` 键名无问题。

### 复验

- `pnpm --dir server typecheck`/`lint`/`test`（32 suites / 219 tests）/`test:e2e`/`validate:data`/`check:boundaries`（122 source files、18 modules、63 module edges、0 cycles）/`build`/`eval:agent`（FakeLlm 三策略 100%，runs=36）通过。
- `pnpm --dir agents typecheck`/`test`（23 tests）通过；`pnpm --dir web typecheck`/`build` 通过（JS 279.43 kB / gzip 84.41 kB）。
- `openspec validate harden-auth-security --strict`：valid；主规格（归档后）校验见归档记录。
- 本地 gitignored `.env.example` 已同步新增安全配置说明（未提交）；用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交；未读取/修改/暴露 `.env`。

## S19：add-oidc-login——可选 OIDC Authorization Code + PKCE 登录与 Web 入口（2026-12-23）

- **关联变更**：`add-oidc-login`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=26`，其中 `reviewable_count=16`、`excluded_count=10`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档与 `*.spec.ts` 默认排除，已人工复核；含 `evals/reports/agent-report.json` JSON 键名与 `.openspec.yaml` 键名审查）
- **coverage**：`total_files=16`（可审文件口径）、`reviewed_files=16`、`skipped_files=0`、`coverage_rate=100%`（16/16）
- **reviewable files**：`server/src/auth/{oidc-config,oidc-client,oidc-store,oidc-service,index}.ts`、`server/src/api/{oidc.controller,auth.controller,auth.guard,index}.ts`、`server/src/security/rate-limit.guard.ts`、`server/src/app.module.ts`、`web/src/{lib/api.ts,components/AuthScreen.tsx,App.tsx}`、`evals/reports/agent-report.json`、`openspec/changes/add-oidc-login/.openspec.yaml`
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS/TSX 代码质量与安全规则、JSON 键拼写规则、YAML 键拼写规则

### 发现与处理

- 未发现 Critical/High/Medium/Low 遗留问题。复核要点：`createOidcConfig` 默认禁用、部分配置/非法 URL/TTL/cookie/claim 抛 `OidcConfigError` 且不含 client secret；`OidcClient` discovery 校验 issuer/endpoint 并缓存、authorization URL 使用 state/nonce/PKCE S256；token 交换使用表单 `code_verifier`/可选 `client_secret`，失败为通用错误不泄露响应体；`verifyIdToken` 仅接受 `RS256`、校验 RSA 签名（未知 kid 刷新一次 JWKS）、`iss/aud/exp/nbf/nonce/sub`，`mapOidcClaimsToPrincipal` 角色默认 `viewer`、非法租户回退默认租户；`OidcPendingStore` state 一次性消费 + TTL，`OidcSessionStore` 不透明随机 token + TTL + 撤销，Cookie `HttpOnly/SameSite=Lax/Path=/` 与可选 `Secure`；`OidcController` 禁用 404、login 302 + state Cookie + no-store、callback 校验 state/失败 400/401 不回显 code/id_token/secret、logout 204 幂等撤销并清 Cookie；`AuthGuard`/`AuthController`/`RateLimitGuard` 的 OIDC 注入均为 `@Optional()`，静态 Token 优先、Cookie 兜底、两者无效 401、都禁用保持本地模式，并识别会话主体限流；Web 仅增加状态查询、OIDC 链接与退出调用，保留 Token/sessionStorage/SSE 行为；`oidc-*.spec.ts`/`api/oidc.spec.ts`、README/ADR/OpenSpec 文档已人工复核；无 `any`/`var`/宽松相等/嵌套三元/危险方法/密钥拼接；报告 JSON 与 `.openspec.yaml` 键名无问题。

### 复验

- `pnpm --dir server typecheck`/`lint`/`test`（35 suites / 235 tests）/`test:e2e`/`validate:data`/`check:boundaries`（127 source files、18 modules、63 module edges、0 cycles）/`build`/`eval:agent`（FakeLlm 三策略 100%，runs=36）通过。
- `pnpm --dir agents typecheck`/`test`（23 tests）通过；`pnpm --dir web typecheck`/`build` 通过（JS 280.04 kB / gzip 84.58 kB）。
- `openspec validate add-oidc-login --strict`：valid；主规格（归档后）校验见归档记录。
- 本地 gitignored `.env.example` 已同步 OIDC 可选配置说明（未提交）；用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交；未读取/修改/暴露 `.env`。

## S20：add-tenant-management-ui——平台管理员租户管理 API 与 Web 面板（2026-12-23）

- **关联变更**：`add-tenant-management-ui`
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=27`，其中 `reviewable_count=17`、`excluded_count=10`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档与 `*.spec.ts` 默认排除，已人工复核；含 `evals/reports/agent-report.json` JSON 键名与 `.openspec.yaml` 键名审查）
- **coverage**：`total_files=17`（可审文件口径）、`reviewed_files=17`、`skipped_files=0`、`coverage_rate=100%`（17/17）
- **reviewable files**：`server/src/tenants/{tenant-admin-config,tenant-management-service,index}.ts`、`server/src/api/{tenants.controller,dto,index}.ts`、`server/src/app.module.ts`、`server/src/auth/auth-config.ts`、`server/src/infra/reset-runtime.ts`、`server/src/runtime/tenant-runtime-registry.ts`、`server/src/security/{audit-log,security.middleware}.ts`、`web/src/{lib/api.ts,App.tsx,components/TenantManagementPanel.tsx}`、`evals/reports/agent-report.json`、`openspec/changes/add-tenant-management-ui/.openspec.yaml`
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS/TSX 代码质量与安全规则、JSON 键拼写规则、YAML 键拼写规则

### 发现与处理

- 未发现 Critical/High/Medium/Low 遗留问题。复核要点：`createTenantAdminConfig` 严格解析 `tenantId:userId`、重复去重、非法格式抛 `TenantAdminConfigError` 且不含其他 env 值；`isPlatformAdmin` 要求 `admin` 角色，认证关闭仅 `default/local`，认证启用要求名单匹配；`TenantManagementService` 仅汇总 default/目录/静态配置/当前租户摘要，只有 initialized 才读 `ticketCount`，不返回其他租户工单内容；create 通过 `forTenant` 首次 seed、已有数据不覆盖；reset 只重置单个 tenantDir（`resetRuntimeDataOnly` 不扫描子租户）、默认保留 runs/traces 且 `includeRuns` 清空目标 traces、失败不影响其他租户；`TenantRuntimeRegistry.resetTenant` 删缓存→重置→工厂重建并更新 defaultRuntime、失败恢复旧缓存；`TenantsController` 有 `RateLimitGuard`/`AuthGuard`、Zod body 校验、403/401/400/503 映射且不泄露内部路径；审计中间件新增 `tenant.create`/`tenant.reset` 路由映射且不记 body/token；`AuthConfig.tenantIds()` 无副作用；Web 面板仅在 admin 角色显示入口、403/400 中文提示、创建/重置后刷新、不打印 token、不改变既有 SSE/工单逻辑；`*.spec.ts` 与 README/ADR/OpenSpec 文档已人工复核；无 `any`/`var`/宽松相等/嵌套三元/危险方法/密钥拼接；报告 JSON 与 `.openspec.yaml` 键名无问题。

### 复验

- `pnpm --dir server typecheck`/`lint`/`test`（38 suites / 248 tests）/`test:e2e`/`validate:data`/`check:boundaries`（131 source files、19 modules、68 module edges、0 cycles）/`build`/`eval:agent`（FakeLlm 三策略 100%，runs=36）通过。
- `pnpm --dir agents typecheck`/`test`（23 tests）通过；`pnpm --dir web typecheck`/`build` 通过（JS 284.96 kB / gzip 85.53 kB）。
- `openspec validate add-tenant-management-ui --strict`：valid；主规格（归档后）校验见归档记录。
- 本地 gitignored `.env.example` 已同步 `TRIAGELOOP_PLATFORM_ADMINS` 说明（未提交）；用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交；未读取/修改/暴露 `.env`。

## S21：refactor-nest-modules——NestJS 应用层模块整理（2026-12-25）

- **关联变更**：`refactor-nest-modules`（OpenSpec change，`skip_specs: true`：纯应用层重构，无 spec 级行为变化）
- **审查模式**：`delegation`，workspace 模式（仓库根目录 `F:\Code\WorkSpace\TriageLoop`）
- **preview**：`total_files=35`，其中 `reviewable_count=21`、`excluded_count=14`（使用 `--exclude 'docs/understand/**,.ua/**'`；Markdown/OpenSpec 文档与 `*.spec.ts` 默认排除，已人工复核）
- **coverage**：`total_files=21`（可审文件口径）、`reviewed_files=21`、`skipped_files=0`、`coverage_rate=100%`（21/21）
- **reviewable files**：`server/src/api/{api-errors,api-exception.filter,approvals.controller,index,overview.controller,runs.controller,tenant-runtime.resolver,tenants.controller,tickets.controller}.ts`、`server/src/app.module.ts`、`server/src/cli/run-ticket.ts`、`server/src/main.ts`、`server/src/composition/app-runtime.ts`、`server/src/modules/{api,auth,insights,runtime,security,tenant}.module.ts`、`server/src/modules/runtime-settings.ts`、`openspec/changes/refactor-nest-modules/.openspec.yaml`
- **规则来源**：`ocr delegate rule --format json` 获取 TS/JS 代码质量与安全规则、YAML 键拼写规则

### 发现与处理

- 未发现 Critical/High/Medium/Low 遗留问题。复核要点：
  - `AppModule` 仅剩 6 个 feature modules + `AppController` / `AppService`；`check:boundaries` 通过（151 source files、22 modules、79 module edges、0 cycles），核心目录未引入 `@nestjs/*`。
  - `RuntimeModule` 的 `RUNTIME_SETTINGS` 与 `TICKET_RUNTIME_SERVICE` 保持原 `allowUnconfiguredLlm: true` 语义；`SecurityModule`/`AuthModule`/`TenantModule`/`InsightsModule`/`ApiModule` 的 provider token、工厂逻辑与依赖方向保持原行为；`main.ts` 仍在 listen 前调用 `configureHttpSecurity`。
  - `TenantRuntimeResolver` 只替换 4 个控制器重复的 `runtimeFor(req)`；`ApiExceptionFilter` 复用 `toHttpException`，保留 400/404/409/502/503、未知错误 500 通用文案与 headersSent 保护；`TicketsController.streamTicket` 在 SSE 开始后仍显式 catch 并写 `run_error`，不改变 SSE 协议。
  - `server/src/app-runtime.ts` 移至 `server/src/composition/app-runtime.ts`，通过 `Compare-Object` 核对仅 import 相对路径变化（`./` → `../`），无业务逻辑改动；CLI 与测试 import 路径同步更新。
  - 新增 `ApiExceptionFilter` 单测覆盖领域错误映射、Nest HTTP 异常透传、未知错误脱敏与 headersSent 分支；现有直接挂载控制器测试补注册同一 filter 与 `TenantRuntimeResolver`；`*.spec.ts` 默认排除但已人工复核。
  - 无 `any`/`var`/宽松相等/嵌套三元/危险方法/密钥拼接；无新增依赖、无 API 路由/响应结构/持久化/提示词变化；`.openspec.yaml` 键名无问题；README、ADR 0022 与图集 README 已人工复核。

### 复验

- `pnpm --dir server typecheck`/`lint`/`test`（41 suites / 271 tests）/`test:e2e`/`check:boundaries`（151 source files、22 modules、79 module edges、0 cycles）/`build` 通过。
- `pnpm --dir web typecheck`/`build` 通过；`pnpm --dir agents typecheck`/`test`（23 tests）通过。
- `openspec validate refactor-nest-modules --strict` 与 `openspec validate --specs --strict`（24 specs）通过。
- 本轮未读取/修改/暴露 `.env`，未调用真实模型；用户生成的 `docs/understand/**` 与 `.ua/**` 未纳入审查/提交。
