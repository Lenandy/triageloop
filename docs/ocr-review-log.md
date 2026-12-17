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
