# macOS 与 Windows 邀请候选版

独立桌面标识为 `io.github.corwin-code.onebridge`，协议为 `onebridge://`。本机配置放在 `~/.onebridge`，数据库为 `onebridge.db`。Windows 安装器只关闭 `onebridge.exe`。自定义目录会检查是否指向原 CC-Switch 数据。专业版保留上游配置管理界面，首次启动显示简洁版。

开发机先用独立系统用户或临时测试用户。执行 `python3 tools/onebridge/verify_contract.py ../onebridge-server` 确认服务端版本及 SHA-256。设置 `ONEBRIDGE_GATEWAY_ORIGIN` 为受控环境的 HTTPS 根源，然后构建。没有配置网关时仍可打开专业版。测试环境先用合成账户，从简洁版登录，按需完成 2FA。只有服务器开放试用活动、线路及商品时才会出现相应操作。

每个托管工具独立签发设备 Key。Claude 使用原生 settings.json 中的环境配置，Codex 使用 config.toml 中的 OneBridge Responses Provider。Codex 的 auth.json 保留。原文件经过加密保存在本机恢复记录中。会话令牌和解密材料在系统凭据库。恢复前比对写入后的摘要。遇到外部修改时显示冲突，保留文件供用户核对。断网可以先恢复本地文件，联网后再次恢复以完成吊销。重装可查询绑定并吊销旧设备。

运行 `pnpm test:unit`、`pnpm typecheck`、`pnpm build:renderer`，然后在 src-tauri 运行 `cargo test --locked --lib --tests`。CI 在同一桌面提交上校验锁文件并运行两个系统的测试。需要重点核验备份、SQLite/WAL、云同步 SQL、导出、日志以及诊断结果中是否出现完整的合成设备 Key。

GitHub 普通候选检查还会在 macOS 构建调试应用，检查标识、深链和本地签名。在 Windows 临时 runner 上构建 MSI，静默安装到独立位置，核对已安装可执行文件摘要与协议处理器，卸载后核对两者都已移除。两项检查不需要生产凭据。

首个公开桌面版本为 `1.0.0`。发版时保持 package.json、Cargo、Tauri 应用版本与 WiX 的 Windows Installer ProductVersion 一致，保留现有 UpgradeCode。

## 签名候选包

发版前先确认 `main` 上最近一次每晚定时运行里，`Backend Checks (macos-15)`、`Backend Checks (macos-15-intel)`、`verify (macos-15)` 和 `verify (macos-15-intel)` 都通过；托管的 macOS 机器分配不到时，手动重跑到通过为止。[原项目 CI](../../.github/workflows/ci.yml) · [双平台专项](../../.github/workflows/onebridge-candidate.yml)

在[桌面发布工作流](../../.github/workflows/release.yml)手动演练签名与公证。内部未签名预览需显式勾选 `allow_unsigned_preview`。手动运行只上传 Actions Artifact。正式发布、双平台凭据与可选更新签名详见[签名与发布](../release-signing-setup.md)。

用全新用户在 Mac 和 Windows 真机分别安装，与 CC-Switch 并存，核查原数据库和更新源。在两个系统上分别接管两种 CLI，完全退出 OneBridge，打开新终端，完成一轮工具调用和续轮。复核本机文件权限、Codex 原登录、用户改动冲突、卸载前恢复及升级后的绑定。窗口关闭重开后通过订单 ID 核对付款状态。将版本、平台、安装包摘要、请求 ID、恢复结果记入私有验收记录。
