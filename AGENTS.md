# OneBridge Desktop 开发入口

本仓库维护基于 CC Switch 的 Tauri 客户端，首发工具为 Claude Code 和 Codex CLI。工程交接列出了已存在的代码入口、可复跑命令，以及独立桌面发行前要验证的行为。[桌面工程交接](docs/onebridge/README.md)

- 桌面与服务端独立发版。接口以服务端的版本化 JSON 为准，更新契约时核对版本、SHA-256 和兼容样例。[服务端交接](https://github.com/Corwin-Code/onebridge-server/blob/main/docs/onebridge/README.md)
- 同步 CC-Switch 必须执行仓内 SOP。从最新 `origin/main` 建独立同步分支和 PR，全部必需 CI 与专项回归通过后才合并。禁止网页 Sync fork 或对已推送的受保护 `main` 执行 `git rebase`。[上游同步 SOP](docs/onebridge/README.md#上游同步-sop)
- 将可复用的项目知识写入 `docs/onebridge/` 并链接到交接页。本机设计原件与隐私资料放在 Git 忽略的 `docs-local/`。涉及凭据的回归使用合成设备 Key。
