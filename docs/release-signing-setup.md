# OneBridge Desktop 签名与发布

[发布工作流](../.github/workflows/release.yml) 仅在 `Corwin-Code/onebridge-desktop` 运行。v1.0.0 通过 `GET /api/v1/public/desktop-version` 检查版本，用户在官网下载并安装。操作系统签名和可选的更新包签名彼此独立。

## 运行方式

| 入口 | 构建方式 | 交付 |
|---|---|---|
| 手动运行，勾选 `allow_unsigned_preview` | 不申请签名环境，不读取签名凭据 | 仅上传名称和安装包文件名带 `-unsigned` 的 Actions Artifact |
| 手动运行，保持默认值 `false` | 正式签名与公证演练 | 仅上传 Actions Artifact |
| 推送 `v*` Tag | 校验版本，检查两个平台的凭据，构建、签名、公证及验签 | 两个平台全部通过后发布 GitHub Release |

只有推送与产品版本一致的 Tag 才能公开发布。`package.json`、Cargo、Tauri 和 WiX 中的版本必须相同。任一必选项缺失会在编译前终止。预览包不能用于官网分发。公开仓库的 Actions Artifact 也可能被有读取权限的用户下载，严禁放入凭据或用户资料。

## 配置位置与权限

在仓库 **Settings → Environments** 创建 `onebridge-signing`。按下表分别录入 Environment secrets 和 Environment variables。不要将凭据写到文件、仓库变量、日志或工单中。

建议保护 `v*` 标签，仅允许发布负责人创建，限制改写和删除。签名环境只允许受保护的 `main` 和 `v*` 标签，可设置人工审批。签名前核对工作流与提交。预检和双平台签名分别申请此环境。仅最后的 Tag 发布任务有 `contents: write`，使用 GitHub 自动提供的短期令牌，无需个人访问令牌。其他任务只有 `contents: read`，检出仓库时不保留身份凭据。

### 必选 Secrets

| 名称 | 用途 |
|---|---|
| `ONEBRIDGE_APPLE_CERTIFICATE` | 含私钥的 Developer ID Application 证书包，P12 文件的单行 Base64 |
| `ONEBRIDGE_APPLE_CERT_PASSWORD` | P12 导出密码 |
| `ONEBRIDGE_APPLE_ID` | 有对应团队公证提交权限的 Apple 账号 |
| `ONEBRIDGE_APPLE_APP_PASSWORD` | 该账号专用于公证的 App 专用密码 |
| `ONEBRIDGE_WINDOWS_PFX` | 含代码签名私钥的 PFX 文件的单行 Base64 |
| `ONEBRIDGE_WINDOWS_PFX_PASSWORD` | PFX 导入密码 |

Windows 流程使用可导入的签名证书。若签名服务只提供硬件或云密钥，应先适配其签名接口，不能导出受限制的私钥或绕过验签。

### 必选 Variables

| 名称 | 用途 |
|---|---|
| `ONEBRIDGE_APPLE_SIGNING_IDENTITY` | 证书中完整的 Developer ID Application 签名身份 |
| `ONEBRIDGE_APPLE_TEAM_ID` | 与证书及公证账号匹配的 Apple 团队 ID |
| `ONEBRIDGE_WINDOWS_TIMESTAMP_URL` | 证书服务商提供的 RFC 3161 时间戳地址 |

### 可选配置

| 类型 | 名称 | 用途 |
|---|---|---|
| Variable | `ONEBRIDGE_GATEWAY_ORIGIN` | 默认 `https://api.onebridge.site`，正式包应使用该地址 |
| Secret | `ONEBRIDGE_UPDATE_PRIVATE_KEY` | Tauri 生成的更新签名私钥文件内容 |
| Secret | `ONEBRIDGE_UPDATE_KEY_PASSWORD` | 加密私钥的解密密码，未加密时留空 |
| Variable | `ONEBRIDGE_UPDATER_PUBLIC_KEY` | 与更新私钥对应的 Tauri 公钥文件内容 |

公私钥齐全才启用更新签名。未配置时跳过，部分配置时警告并跳过。已启用但无法签名或缺少签名产物时构建失败。此选项不会启用应用内自动安装，也不会替代 Apple 公证或 Windows 签名。

## 验收清单

1. 在 **Actions → OneBridge Desktop Release** 对已审查的提交手动演练。保持默认值即可验证签名流程。内部预览需显式勾选未签名选项。
2. macOS 产出 Apple Silicon 和 Intel 共用的 Universal DMG。检查应用架构、签名身份、团队 ID、应用与 DMG 的公证票据和 Gatekeeper 结果。Windows x64 检查 MSI、MSI 内的应用及 NSIS 安装程序的 Authenticode 签名、证书指纹和时间戳。
3. 下载最终的 `OneBridge-v<版本>` 或 `OneBridge-v<版本>-unsigned` Artifact。核对 DMG、MSI、EXE 和 `SHA256SUMS.txt`。在解压目录运行 `shasum -a 256 -c SHA256SUMS.txt` 或 `sha256sum --check SHA256SUMS.txt`。启用更新签名时还会包含更新归档、签名和 `latest.json`。
4. 正式发布前核对目标提交和 Tag。发布任务会再次校验摘要与远端 Tag 指向。此工作流只发布桌面仓库的资产，不改官网、支付或生产服务器。
