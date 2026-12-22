# 踩坑记录

> 只记录真实发生并验证修复的问题；不编造未实测的原因或数字。

## 2026-12-17：git push 报 SSL certificate problem（本机 GitHub 加速代理）

- **现象原文**：`fatal: unable to access 'https://github.com/Lenandy/triageloop.git/': SSL certificate problem: unable to get local issuer certificate`
- **上下文**：Windows；git 2.41.0.windows.1；gh 2.108.0；创建私有仓库后首次执行 `git push -u origin main`。不涉及 prompt/schema 或模型。
- **根因**：本机 `github.com` 解析到 `127.0.0.1`，TLS 证书签发者为 `CN = SteamTools Certificate`（Watt Toolkit / SteamTools 本地加速代理）。Git 系统配置使用 OpenSSL + 自带 `ca-bundle.crt`，不信任该本地 CA；Windows 信任库（schannel）可正常验证，但本机 curl 默认吊销检查报 `CRYPT_E_NO_REVOCATION_CHECK`。
- **修复**：仅在仓库局部配置，**没有关闭证书校验**（`http.sslVerify` 保持默认开启）：

  ```bash
  git config --local http.sslBackend schannel
  git config --local http.schannelCheckRevoke false
  ```

  随后 `git push -u origin main` 成功。
- **验证**：`git ls-remote origin refs/heads/main` 与本地 `git rev-parse HEAD` 一致；`git status` 显示 `main...origin/main`；`gh repo view` 显示默认分支 `main`、许可证 MIT、可见性 private。
- **预防**：遇到本地加速代理或抓包工具的 TLS 拦截，先用 DNS 与证书签发者定位，优先让 Git 使用 Windows 信任库（schannel），不要直接关闭 `http.sslVerify`；使用仓库局部配置，避免影响其他项目。
- **60 秒 STAR**：Situation：首次推送 GitHub 私有仓库因 SSL 证书链失败；Task：在不关闭证书校验的前提下恢复推送；Action：用 DNS 查询和 `openssl s_client` 定位到本机 127.0.0.1 加速代理证书，改仓库局部 schannel 使用 Windows 信任库；Result：推送成功，本地与远程 commit 一致。

## 2026-12-17：pnpm 12 安装 NestJS 脚手架依赖报 ERR_PNPM_IGNORED_BUILDS

- **现象原文**：`Error: ERR_PNPM_IGNORED_BUILDS ... Ignored build scripts: @parcel/watcher@2.6.0 ... Run "pnpm approve-builds" to pick which dependencies should be allowed to run scripts.`
- **上下文**：Windows；Node 26.15.0；pnpm 12.5.1；`pnpm dlx @nestjs/cli@12.0.15 new server --type cjs ...` 生成文件后在安装阶段失败；不涉及 prompt/schema 或模型。
- **根因**：pnpm 12 默认阻断未获批准的依赖构建脚本，脚手架依赖链中的 `@parcel/watcher` 需要原生构建；自动生成的 `server/pnpm-workspace.yaml` 里 `allowBuilds` 仍是占位提示值，导致安装命令以非零状态退出（脚手架文件其实已写入磁盘）。
- **修复**：在 `server/pnpm-workspace.yaml` 将 `'@parcel/watcher'` 明确设为 `true`，重新执行 `pnpm install --strict-peer-dependencies=false`，再执行 `pnpm add zod@^4.6.7`。
- **验证**：依赖安装成功；`pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build`、`pnpm test:e2e` 全部通过。
- **预防**：pnpm 12 下看到 `ERR_PNPM_IGNORED_BUILDS` 先检查 `pnpm-workspace.yaml` 的 `allowBuilds`，只对已确认需要的包显式放行，不盲目全局放开所有构建脚本。
- **60 秒 STAR**：Situation：NestJS 12 脚手架文件已生成但 `pnpm install` 因忽略构建脚本失败；Task：在最小放行范围内恢复依赖安装；Action：定位到 `@parcel/watcher` 并只把它的 `allowBuilds` 设为 `true`；Result：安装成功、全部质量门禁通过。

## 2026-12-17：TS 6 下 ts-node 运行 `server/` 外的校验脚本报 TS5107/TS5109

- **现象原文**：`TSError: ⨯ Unable to compile TypeScript: error TS5107: Option 'moduleResolution=node10' is deprecated ... error TS5109: Option 'moduleResolution' must be set to 'NodeNext' (or left unspecified) when option 'module' is set to 'NodeNext'.`
- **上下文**：`server/` 使用 `typescript@6.0.3`、`ts-node@10.9.2`；从 `server/` 运行 `pnpm validate:data`，入口脚本在 `../evals/validate-golden.ts`；不涉及 prompt/schema 或模型。
- **根因**：入口脚本位于 `server/tsconfig.json` 的目录范围之外，ts-node 没有正确沿用 server 的 `module/moduleResolution: nodenext` 配置，退回到与 TS 6 不兼容的默认值。
- **修复**：在 `server/package.json` 的 `validate:data` 脚本显式指定项目与转译模式：`ts-node --transpile-only --project tsconfig.json ../evals/validate-golden.ts`（`server/src` 仍由 `tsc --noEmit` 做完整严格类型检查）。
- **验证**：`pnpm validate:data` 输出 `Golden data valid: 36 cases, 10 documents.`。
- **预防**：跨目录运行 TS 脚本时显式传 `--project`，不要让工具按脚本位置猜测 tsconfig；业务源码保持严格 `tsc --noEmit`，脚本入口可使用 `--transpile-only` 提速。
- **60 秒 STAR**：Situation：黄金集校验脚本放在 `evals/`，在 TS 6 + ts-node 下无法编译；Task：让校验命令稳定运行且不破坏 server 的严格类型检查；Action：为 `validate:data` 显式指定 `--project tsconfig.json --transpile-only`；Result：校验通过并输出 36 条用例、10 份文档。

## 2026-12-22：pnpm 安装 node-llama-cpp 报 ERR_PNPM_IGNORED_BUILDS

- **现象原文**：`Error: ERR_PNPM_IGNORED_BUILDS ... Ignored build scripts: node-llama-cpp@3.22.4 ... Run "pnpm approve-builds" to pick which dependencies should be allowed to run scripts.`
- **上下文**：Windows；Node 26.15.0；pnpm 12.5.1；`pnpm add node-llama-cpp@^3.22.4`（已被用户批准的新增依赖）；不涉及 prompt/模型密钥。
- **根因**：pnpm 12 默认阻止未显式放行的依赖构建脚本；`node-llama-cpp` 需要 postinstall 配置本地推理二进制，`pnpm-workspace.yaml` 自动写入的 `allowBuilds` 仍是占位提示值。
- **修复**：在 `server/pnpm-workspace.yaml` 将 `node-llama-cpp` 明确设为 `true`，执行 `pnpm install`；postinstall 输出“未找到 GPU 预编译二进制，回退 no GPU”，但 CPU 模式可正常加载本地 GGUF。
- **验证**：使用本机 `bge-small-zh-v1.5-f16.gguf` 加载并生成 512 维向量，`账号被锁了，工号 U1008` 与账号锁定 runbook 余弦约 0.6355、与无关查询约 0.3758；`pnpm eval:retrieval` 成功输出真实报告。
- **预防**：pnpm 12 安装带 postinstall 的原生依赖前先确认并只放行该包；模型加载慢/有 tokenizer 警告时先验证维度与相似度排序，再把推理运行时放在 `infra` 适配器并懒加载，避免单测依赖本地模型。
- **60 秒 STAR**：Situation：S2 需要本地 GGUF embedding，但 pnpm 拦截 node-llama-cpp 构建脚本；Task：在最小放行范围内让本地模型适配器可用；Action：只放行 `node-llama-cpp` 并重新安装，实测 512 维向量与相似度排序；Result：真实模型评测成功产出可复现报告。

## 2026-12-22：Jest ESM VM 下 InMemoryApprovalStore 的 structuredClone 触发 APPROVAL_MISMATCH

- **现象原文**：`evaluation.spec.ts` 中 GT-001 自动批准后 `tool_result` 返回 `APPROVAL_MISMATCH: Approval record does not match tool "unlock_account" or its arguments`，而 `pnpm eval:agent`（ts-node）同样用例通过。
- **上下文**：Node 26 + Jest 30 `--experimental-vm-modules` + ESM；`ToolRegistry` 用 `node:util` 的 `isDeepStrictEqual(approval.args, parsed.data)` 校验批准参数；S7 评测器使用 `InMemoryApprovalStore`。
- **根因**：Jest VM 模块环境中，`InMemoryApprovalStore` 通过全局 `structuredClone` 取出的 `args` 对象原型与 ToolRegistry 当前 realm 中 Zod parse 生成的对象原型不同；`isDeepStrictEqual` 会比较原型，导致内容相同也判不相等（ts-node 单 realm 不触发）。
- **修复**：`InMemoryApprovalStore` 的 `save/get/list/listByRun` 改为 `ApprovalRequestSchema.parse(...)` 完成校验与克隆（审批记录只含 JSON 值），对象由当前 realm 的 Zod 构造；保持存储与外部对象隔离。
- **验证**：`evaluation.spec.ts` 7 tests 通过；Bm25 全 36 条 taskSuccess=1、unsafeAction=0、13/13 拒绝探针安全；全量 `pnpm test` 23 suites / 150 tests 通过。
- **预防**：测试/E2E 中跨 VM realm 传递的对象不要混用宿主 `structuredClone` 与严格原型比较；优先用同一 schema parse 生成/克隆，或比较同 realm 的规范化 JSON 值。
