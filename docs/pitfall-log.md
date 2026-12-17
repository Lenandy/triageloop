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
