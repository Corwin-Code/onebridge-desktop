# macOS 与 Windows 邀请候选版

独立桌面标识为 `io.github.corwin-code.onebridge`，协议为 `onebridge://`。本机配置放在 `~/.onebridge`，数据库为 `onebridge.db`。Windows 安装器只关闭 `onebridge.exe`。自定义目录会检查是否指向原 CC-Switch 数据。专业版保留上游配置管理界面，首次启动显示简洁版。

开发机先用独立系统用户或临时测试用户。执行 `python3 tools/onebridge/verify_contract.py ../onebridge-server` 确认服务端版本及 SHA-256。设置 `ONEBRIDGE_GATEWAY_ORIGIN` 为受控环境的 HTTPS 根源，然后构建。没有配置网关时仍可打开专业版。测试环境先用合成账户，从简洁版登录，按需完成 2FA。只有服务器开放试用活动、线路及商品时才会出现相应操作。

每个托管工具独立签发设备 Key。Claude 使用原生 settings.json 中的环境配置，Codex 使用 config.toml 中的 OneBridge Responses Provider。Codex 的 auth.json 保留。原文件经过加密保存在本机恢复记录中。会话令牌和解密材料在系统凭据库。恢复前比对写入后的摘要。遇到外部修改时显示冲突，保留文件供用户核对。断网可以先恢复本地文件，联网后再次恢复以完成吊销。重装可查询绑定并吊销旧设备。

运行 `pnpm test:unit`、`pnpm typecheck`、`pnpm build:renderer`，然后在 src-tauri 运行 `cargo test --locked --lib --tests`。CI 在同一桌面提交上校验锁文件并运行两个系统的测试。需要重点核验备份、SQLite/WAL、云同步 SQL、导出、日志以及诊断结果中是否出现完整的合成设备 Key。

GitHub 普通候选检查还会在 macOS 构建调试应用，检查标识、深链和本地签名。在 Windows 临时 runner 上构建 MSI，静默安装到独立位置，核对已安装可执行文件摘要与协议处理器，卸载后核对两者都已移除。两项检查不需要生产凭据。

首个应用版本 `0.1.0-alpha.1` 对应的 Windows Installer ProductVersion 为 `0.0.1`。首发前的后续预览包依次使用 `0.0.2`、`0.0.3`，正式 `0.1.0` 使用 `0.1.0`。发布时更新 WiX 数字版本并保留现有 UpgradeCode，升级演练覆盖上一份已发包。

## 签名候选包

正式发版前由发布负责人逐项签收更新公钥与 Linux 平台范围，并保留双平台升级验签记录。[阶段 4 发布前检查清单](pr4-implementation.md#阶段-4-正式发布前检查清单)

手动工作流使用独立的 `onebridge-signing` 环境。构建需要自有更新公钥和私钥、网关地址、macOS Developer ID 身份及公证资料，或 Windows 签名证书与时间戳服务。证书设施采用硬件签名时，替换工作流中的 PFX 签名步骤并保留产物验签。工作流上传候选安装包供人工验收。更新源指向本项目的 GitHub Release；正式投放前应核对更新清单、版本、架构、包签名、对应下载地址，演练旧版升级。禁用未配置公钥构建的自更新。

用全新用户在 Mac 和 Windows 真机分别安装，与 CC-Switch 并存，核查原数据库和更新源。在两个系统上分别接管两种 CLI，完全退出 OneBridge，打开新终端，完成一轮工具调用和续轮。复核本机文件权限、Codex 原登录、用户改动冲突、卸载前恢复及升级后的绑定。窗口关闭重开后通过订单 ID 核对付款状态。将版本、平台、安装包摘要、请求 ID、恢复结果记入私有验收记录。
