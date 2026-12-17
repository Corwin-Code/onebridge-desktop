# PR 4 实施与验收 · 登录、原生接入与三端界面

本版使用 `onebridge_desktop.html`，SHA-256 为 `6fc9fa992c4b345ff87a0cb757919f267f7a608432c540628b977f0f6442a018`。暖米白窗口支持简洁与专业模式，数据和操作由 Tauri IPC 提供。官网预览仅在 `?preview` 模式渲染展示外框，Tauri 使用原生窗口和独立滚动的内容区。登录沿用 draft.3，三个工具的账户资料和设备接管统一使用 draft.4。[契约锁](../../contracts/onebridge/lock.json)

## 历史认证与接管计划

以下为 draft.2 / draft.3 阶段的记录。当前的浅色外观、三工具和运维诊断范围见本页末尾的三端发布核对。

桌面视觉和交互以私有 `docs-local/onebridge/` 中的《OneBridge Desktop — 0.1.0-draft.2 精确对齐 V1 施工原型》为基准，SHA-256 为 `1eb547954b3147170419e4319ed0c6d71efbde2a2c0eec574393bd8c05f32dfc`。以登录窗口、简洁版工具卡、账户与账单、原生扫码、体检及专业版入口为逐屏对照项。模拟登录、二维码和原型示例数字均需接实际控制面。认证变化使用服务端独立版本化的 draft.3 快照。[服务端契约](https://github.com/Corwin-Code/onebridge-server/blob/onebridge/v1-rollout/contracts/onebridge/v1/draft.3/openapi.json)

| 增量 | 工程入口 | 交付与验证 |
| --- | --- | --- |
| 登录窗口 | `src/components/OneBridgeExperience.tsx`、`src-tauri/src/onebridge/control.rs` | 默认邮箱加六位验证码，提供发送、冷却、重发及验证。保留密码第二页。新邮箱首次成功自动注册，站点要求邀请时就地补齐。仅 `requires_2fa` 展示 TOTP。未部署新能力的服务端仍有可用的密码入口。 |
| GitHub / Google | 原生控制命令、`src-tauri/src/lib.rs` 深链分派、`onebridge/vault.rs` | 底部展示提供方入口和启用状态。用系统默认浏览器启动；原生生成并保存 verifier、state、provider 与过期时间，冷启动/已打开/单实例转交均能回到同一笔事务。匹配 `onebridge://auth/callback` 后处理成功、取消、过期和重复回调。只有状态或错误传给 WebView。系统凭据库保管会话。 |
| 三态顶栏 | 主窗口、专业版共用主题提供器、托盘与启动页 | `onebridge.themeMode` 取 `system / light / dark`，默认跟随系统；监听 `prefers-color-scheme`。本地 `onebridge.experienceMode` 管理简洁/专业，两者可独立组合。冷启动、系统切换、托盘和两窗口一致，CLI 文件和服务端绑定无写入。 |
| 一键接通全部工具 | 简洁版复用逐工具的原生接管、恢复与设备查询 | “Claude Code”和“Codex（CLI / 桌面端通用）”共用一个入口。每个工具保留单独的就绪状态、模型与绑定。已接通跳过，有可用模型的工具分别提交。逐项展示成功/失败，并能重试单项。既有绑定冲突交给显式找回/轮换。 |
| 原生文件与协议 | `src-tauri/src/onebridge/managed.rs` 及单工具接管日志 | Claude 写 `~/.claude/settings.json`，走 Messages；Codex 写有效本地配置目录下的 `config.toml`，走 Responses。共用同一 Codex 用户配置的 CLI 与桌面各重启验证。明确提示“重启 Codex 生效”。保持 `auth.json`、未知 TOML 段落及外部变更冲突确认。 |

默认本机 Codex 用户目录是 `~/.codex`。桌面启动的 GUI 可能缺少终端环境变量，托管配置应能仅凭所写原生文件连接。显式 `CODEX_HOME`、受管策略、项目覆盖及 WSL/SSH 远程环境可能解析到其他有效配置；体检展示实际目标文件，分开验证。一个 Codex 工具绑定服务于读取同一文件的两个本机客户端。Claude 和 Codex 仍各用 `(installation_id, tool)` 绑定，各自可吊销。[Codex 配置说明](https://developers.openai.com/codex/config-basic/)

## 逐项验收

1. 在两个系统分别测新/老邮箱、错误码、重发、限频、过期、同码并发，以及注册关闭时已有账号登录。未开启 TOTP 看不到输入框，开启时三个登录入口均完成挑战后才有会话。
2. 每个提供方在两个系统各测一次打开默认浏览器到返回桌面的往返。覆盖应用已退出、取消、回调延迟/重复、错 state 和错 verifier。用合成凭据检查 SQLite、日志、导出、诊断及请求 URL。凭据库不可用时给用户可恢复的失败状态。
3. 顶栏分别选三种外观，切换两种体验模式再重启。跟随系统时实时生效，显式值覆盖系统变化。比较前后两份 CLI 配置摘要与设备绑定列表。
4. 从两份带用户配置的文件开始接通全部工具。故意让第二项发生普通文件冲突，第一项仍能调用，重试只处理失败项。单独吊销 Claude 后，同一 Codex 配置下的两个客户端仍按其绑定工作。退出 OneBridge，在新终端和重启后的 Codex 桌面实测原生工具往返，再逐项恢复。
5. Web 入口对照服务端商业控制台原型，与桌面共享价目、订单和账单数据。签名、公证和真实供应商验收记录按候选版本归档。[桌面候选版验收](invitation-build.md)

## 阶段 4 正式发布前检查清单

- [ ] **更新验签公钥。** 当前 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey` 为空。正式发版前填入 OneBridge 专属更新签名公钥，并核对它与 `onebridge-signing` 环境的 `ONEBRIDGE_UPDATER_PUBLIC_KEY` 一致。启动代码从编译时变量注册更新器，该变量为空时不会注册。私钥只保存在签名环境。用 macOS 和 Windows 的上一份受信安装包验证正常签名升级成功、错误签名被拒绝，归档版本、公钥指纹与结果。[Tauri 配置](../../src-tauri/tauri.conf.json) · [更新器注册](../../src-tauri/src/lib.rs) · [签名流程](../../.github/workflows/onebridge-sign.yml)
- [ ] **Linux 凭据库与首发范围。** `vault.rs` 的读、写、删除在 macOS 使用钥匙串，在 Windows 使用凭据管理器，Linux 暂不支持。首发前核对下载入口、平台说明及更新清单仅将 macOS 和 Windows 列为支持 OneBridge 托管登录与接管的平台。未来开放 Linux 时，先验收系统凭据库的读写删除、不可用时的错误反馈及敏感数据脱敏，禁止降级为明文存储。[系统凭据实现](../../src-tauri/src/onebridge/vault.rs)

## 三端发布核对

桌面窗口和官网体验区都使用服务器仓库 `deploy/onebridge-site/window/` 的页面、字典、事件处理和 Tailwind 3.4.17 样式。桌面契约锁同时固定原型、静态资产构建源所在的服务端提交。每次 UI 发布执行以下检查。

- [ ] 在两个视口检查三工具两列及状态不换行、02-window 窗标、托盘和安装包图标、语言菜单点击外部收起和 Esc。将截图与原型同位置比较，分别记录真实账户数据与视觉差异。
- [ ] 核对包内 `window/` 与官网 `site-assets/window/` 的文件集合及所有摘要，包含字体、字体许可与图标。
- [ ] 登录、赠额、扫码、凭据吊销、外部修改后的恢复均用真实后端。桌面退出后两个 CLI 和 WorkBuddy 的配置仍生效。
- [ ] WorkBuddy 使用官方原生模型列表、自备设备 Key 及 `/v1/chat/completions`。服务端完成到 Responses 的转换与严格计费。分别验证配置原子写入、Unix 0600、Windows 当前用户 ACL、原配置字节恢复、数据库与导出脱敏。
- [ ] 普通用户页面的注册体验金额文案、真实凭据与面向运维的诊断工具入口须通过产物扫描。安装、升级、卸载及正式签名继续执行既有发行清单。
