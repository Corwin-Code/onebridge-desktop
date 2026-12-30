# OneBridge 桌面工程交接

正式发布、凭据配置与未签名预览见[签名与发布](../release-signing-setup.md)。桌面候选版的构建、契约锁和真机验收入口见[邀请试点桌面发行](invitation-build.md)。

当前候选版使用 Tauri、Rust、React 和 TypeScript。托管工具包括 Claude Code、Codex（CLI 与桌面端）和 WorkBuddy。桌面负责原生配置、扫码和查看最近用量，完整账务与管理操作由 Web 控制台承载。[全局架构](https://github.com/Corwin-Code/onebridge-server/blob/main/docs/onebridge/onebridge_v1_architecture.md)

## 服务端契约

设备接管和桌面登录都以契约锁顶层的 draft.6 版本构建请求头：账户响应要回显这个版本，登录方式的应答要以它作 `auth_contract_version`，否则桌面拒绝。draft.6 的设备与钱包部分和 draft.5 相同，登录部分增补了经浏览器登录；契约锁的 `desktop_auth` 与顶层指向同一份文件。draft.2 仅保留为旧版快照。公开目录使用 model_catalog 2.1.0，桌面读取其中的输入、缓存读取和输出三项价格。账户资料、通知与版本信息采用 account_sync 1.0.0。各 OpenAPI 3.1.1 快照的提交、路径和摘要由契约锁固定。锁里只有一个提交：把它往前挪时，五项快照的版本和摘要都按那个提交重算，`src/public/window/` 也换成那个提交的窗口构建结果，再跑[原生窗口](#原生窗口)一节末尾的两条比对命令。服务端要先部署含 draft.6 的版本，这一版桌面才能登录和接管：更早的服务端对 draft.6 的请求头回显 draft.2，登录方式应答 draft.3。WorkBuddy 向其原生 Chat Completions 入口发送请求，再由网关转换为 Responses。[契约锁](../../contracts/onebridge/lock.json) · [服务端交接与协议测试](https://github.com/Corwin-Code/onebridge-server/blob/main/docs/onebridge/README.md)

## 改动入口与 PR 4 验收

| 入口 | 设计约束与验证方法 |
| --- | --- |
| [应用标识](../../src-tauri/tauri.conf.json) · [数据目录](../../src-tauri/src/config.rs) · [深链](../../src-tauri/src/deeplink/) | 为 OneBridge 分配独立的应用标识、深链、数据与同步目录、SQLite、钥匙串命名空间、更新源和签名信任。在已安装原版的机器上并排安装，验证两个版本分别读写自己的数据、接收自己的更新。 |
| [原生窗口](../../src/components/OneBridgeWindow.tsx) · [桌面控制](../../src/components/OneBridgeExperience.tsx) | 工作台共四页。「模型与价目」同时提供官方价目与线路管理，旧版偏好不影响入口。账户、设备与快照在侧栏底部的设置中。 |
| [Claude 配置](../../src-tauri/src/live/project/claude.rs) · [Codex 配置](../../src-tauri/src/live/project/codex.rs) | 用户会话和刷新令牌进系统钥匙串。每个工具使用独立可撤销设备 Key，Rust 短时注入原生文件。Claude Code 走 Messages，Codex 使用独立 provider、`wire_api = "responses"` 并保留原有官方登录。退出桌面，在新终端用两个 CLI 各做一次工具往返。 |
| [现有配置写入和备份](../../src-tauri/src/live/engine.rs) · [SQLite 备份与导出](../../src-tauri/src/database/backup.rs) | 接管或恢复前比对文件摘要，外部工具已改写时提示用户选择。原生配置及临时文件在 Unix 用 `0600`，Windows 用当前用户 ACL。应用数据只保留绑定 ID、掩码和模板，使用合成 Key 检查 SQLite/WAL、备份、导出、同步、日志与诊断包。 |

**登录与人机验证。** 登录窗口按 `GET /api/v1/client/auth/methods` 的应答显示入口。`email_code`、`password`、`oauth_providers` 说的是原生窗口自己能做什么，`browser_login` 为真时提供“在浏览器中登录”。站点开启人机验证后前三项都关闭（验证控件只能在站点自己的网页里运行），窗口收起表单，只留浏览器入口和一句说明。经浏览器登录沿用 GitHub、Google 的 PKCE 往返，`provider` 为 `browser`：系统浏览器里登录站点并点“允许”，深链带回一次性授权码，原生层核对 state 后用 verifier 兑换；账号开了 TOTP 的照常进入第二步。这条路不带邀请码，新账号的邀请码由网页在注册时询问。待完成状态存在钥匙串的 `oauth-pending`，保留到 `oauth/start` 应答的 `completes_in`（浏览器登录为 16 分钟），其间重启桌面仍可完成。原生表单被 `browser_verification_required` 拒绝时，窗口重读登录方式。[登录界面](../../src/components/OneBridgeLogin.tsx) · [原生登录](../../src-tauri/src/onebridge/control/login.rs) · [界面用例](../../tests/components/OneBridgeLogin.test.tsx) · [服务端的规则](https://github.com/Corwin-Code/onebridge-server/blob/main/docs/onebridge/pr2-desktop-auth.md#人机验证与登录并存)

**设备恢复。** 重装或从脱敏备份恢复时，先按已登录用户查询设备列表。主动轮换使用当前 `expected_binding_id` 和幂等键。界面依据服务端返回值展示绑定状态。运维可通过认证边缘接口验证实际 Key。真实用户凭据只参与本地原生配置及其授权请求。

**绑定冲突与断开。** 新接管在向网关申请设备 Key 之前，先用占位 Key 在本机走一遍写入逻辑。`apiKeyHelper`、Codex `profile`、同名 Provider、同名模型和残留的设备 Key 在这一步报出，此时网关还没有签发 Key。绑定返回 409 时按契约恢复一次。`binding_exists` 采用响应里的当前 `binding_id`，`binding_changed` 和 `idempotency_conflict` 翻页重读本人设备列表，找出本安装该工具的有效绑定。随后清除本地操作记录，用新的幂等键轮换该绑定，槽位为空时改为普通绑定。第二次冲突交给用户处理。托管文件在接管后被改动时无法整文件回滚，断开时保留当前文件，撤销设备 Key 并清除恢复记录。文件里残留的已撤销 Key 由用户移除，或在设置中恢复快照，覆盖前的存档不含该 Key。原生层用稳定的错误码报告这些冲突，文案由[界面](../../src/components/OneBridgeExperience.tsx)按语言给出。[绑定与断开实现](../../src-tauri/src/onebridge/control.rs)

**充值与账单。** 由 `qr_payload` 在本地制码，轮询自己的订单，在已付款待入账和已到账两种状态显示不同提示。所有服务额度按 CNY 的整数字符串精确解析，¥1 对应 `100000000` 单位。已知零和未知分别显示，覆盖今日消费、缓存节省、token 读写及 TTFT。体检与复制请求 ID 为 V1 范围，服务端诊断码上报排入 V1.5。

## 本地开发

从仓库根目录开始。本地 Node 由 `.node-version` 固定为 22.12.0，`package.json` 的 `packageManager` 固定 pnpm 10.12.3，Rust 工具链由 `rust-toolchain.toml` 指定为 1.95。安装依赖前核对 `node --version` 和 `pnpm --version`。复现 GitHub 前端作业时使用工作流指定的 Node 20。运行桌面需要 Tauri 对应平台的系统依赖。[工程配置](../../package.json) · [三平台 CI](../../.github/workflows/ci.yml)

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test:unit
```

界面开发使用 `pnpm dev:renderer`。原生应用使用独立的 OneBridge 数据目录和钥匙串。两种 CLI 的真实配置属于用户，联调使用独立系统测试账户运行 `pnpm dev`，并核对数据库及 CLI 文件的实际路径。Rust 侧的全量用例按 CI 安装平台依赖与 cargo-nextest 后运行 `cargo nextest run --manifest-path src-tauri/Cargo.toml --profile ci`，只在一次性环境或独立系统测试账户里跑。继承自 CC Switch 的代码里有打开终端、执行卸载脚本、读取 CLI 登录钥匙串的路径，全量用例不在日常使用的账户下执行。[Provider 用例](../../src-tauri/tests/integration/provider_service.rs) · [Codex 配置用例](../../src-tauri/tests/integration/golden/codex_red_lines.rs)

**开 PR 前的 macOS 检查。** GitHub 托管的 macOS 机器经常分配不到，作业排队 15 分钟后被取消并连带 `CI gate` 失败，所以 PR 和 push 的 CI 不带 macOS 作业，两种 macOS 只在每晚定时和手动运行时执行。开桌面端 PR 前，在 Mac 上的独立工作树里跑下面三条，把结果写进 PR 说明。主目录指到临时目录后，`security` 找不到登录钥匙串，用例读不到也写不进真实凭据和 CLI 配置。

```sh
tmp=$(mktemp -d) && mkdir -p "$tmp/home" "$tmp/claude" "$tmp/codex" dist
run() { env HOME="$tmp/home" CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}" RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}" \
  CC_SWITCH_TEST_HOME="$tmp/home" CLAUDE_CONFIG_DIR="$tmp/claude" CODEX_HOME="$tmp/codex" "$@"; }
run cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
run cargo nextest run --manifest-path src-tauri/Cargo.toml --profile ci --no-run
run cargo nextest run --manifest-path src-tauri/Cargo.toml --profile ci --lib onebridge::
```

第一条检查全部目标的编译和 lint，macOS 专属实现在内。第二条把全部测试编译并链接出来，不执行。第三条执行 OneBridge 自己的用例，它们只用各自的临时目录和本机回环端口。继承来的全量用例由每晚运行覆盖。改动涉及 macOS 专属代码（`target_os = "macos"`、托盘、终端启动等）时，再对分支手动运行一次 `gh workflow run ci.yml --ref <分支>`，把那次运行的结果一并写进 PR 说明；托管机器分配不到时隔一阵重跑。不把开发机注册成自托管机器：仓库是公开的，外来 PR 的代码会在本机执行。正式发版前的要求见[邀请候选版](invitation-build.md)。[原项目 CI](../../.github/workflows/ci.yml)

## 上游同步 SOP

每 **2–4 周**按固定周期评估一次 CC-Switch，平时忽略 GitHub 的 `behind` 提示。只有上游发布高危安全补丁，或 OneBridge 需要新模型协议适配时，才提前发起同步。禁止使用 GitHub 网页的 **Sync fork** 按钮，禁止对已推送且受保护的 `main` 执行 `git rebase`。

**建分支与合并。** 从干净工作树操作，确认 `origin` 指向 `Corwin-Code/onebridge-desktop`、`upstream` 指向 `farion1231/cc-switch`。初次克隆缺少上游时执行 `git remote add upstream https://github.com/farion1231/cc-switch.git`。从刚获取的 `origin/main` 创建独立分支 `sync/upstream-YYYYMMDD`。

```sh
git fetch origin
sync_branch="sync/upstream-$(date +%Y%m%d)"
git switch --no-track -c "$sync_branch" origin/main
git fetch upstream && git merge upstream/main
```

如有冲突，仅在同步分支解决，逐个暂存已核对的文件，再执行 `git merge --continue`。同步 PR 只包含上游合并及必要适配。记录触发原因、`origin/main` 和 `upstream/main` 的完整 SHA、候选 `HEAD` 和冲突取舍，再向 OneBridge fork 的 `main` 提交 PR。

```sh
git push -u origin "$sync_branch"
gh pr create --repo Corwin-Code/onebridge-desktop --base main --head "$sync_branch"
gh pr checks "$sync_branch" --repo Corwin-Code/onebridge-desktop --required --watch
```

**合并门槛。** 原项目测试和 OneBridge 专项须在同一候选 SHA 上实际执行。全部必需 CI 通过、下列重点回归有通过证据后，才可合并。若等待期间主干前进，在同步分支执行 `git fetch origin && git merge origin/main`，推送后按新的候选 SHA 重验。合并后按 PR 的合并 SHA 回读 `main` 的 `push` 运行，记录最终结论及失败作业链接。

- **原项目与双平台 CI。** 核对 `CI gate` 汇总的实际执行作业，并检查原生与前端两套全量用例都跑过。PR 上每套只跑一遍：改动落在 `src-tauri/`（原生）或 `src/`、`tests/`（前端）时，由 `CI gate` 汇总的 `Backend Checks`、`Frontend Checks` 和 `Frontend Tests` 来跑，`verify (windows-2022)` 不重跑那一套；改动没落在这些路径时（只改契约、文档、工作流等），`CI gate` 那边不跑，由 `verify (windows-2022)` 跑。所以 PR 上前端用例只在 Linux 上跑，原生用例在 Linux 和 Windows 上跑。push 到 `main`、每晚定时和手动运行时，`verify` 两套都跑，Windows 上的前端用例由它覆盖。这条分工写在 `verify` 的 `covered` 一步，[candidateWorkflow.test.ts](../../tests/config/candidateWorkflow.test.ts) 守着它不超出 `ci.yml` 的路径规则。`verify` 和 `Backend Checks` 各自的两个 macOS 作业（`macos-15` 和 `macos-15-intel`）只在每晚定时和手动运行时执行，不参与合并门槛；PR 上的 macOS 检查在本机跑，结果写进 PR 说明，做法见[本地开发](#本地开发)。记录 Provider 切换、备份和更新器所受的影响。路径过滤跳过的相关用例须在同一候选提交补跑。[原项目 CI](../../.github/workflows/ci.yml) · [双平台专项](../../.github/workflows/onebridge-candidate.yml)
- **配置原子写入与按字段恢复。** 在隔离的测试账户接管 Claude 和 Codex，模拟写入失败，检查原配置完整可读。接管后修改一个非托管字段，恢复时应保留用户改动、还原托管字段。用户改动过托管字段时应报告冲突并保留文件。当前托管适配器按整份文件摘要判定冲突，已有整文件回滚用例。冲突态的断开保留当前文件并撤销设备 Key，不还原托管字段。按字段恢复须单独记录实测结果，缺覆盖时在同步 PR 标明缺口。[托管写入与恢复实现](../../src-tauri/src/onebridge/managed.rs)
- **钥匙串隔离与脱敏。** 在 macOS 钥匙串和 Windows 凭据管理器分别验证 OneBridge 与 CC-Switch 的凭据命名空间，用合成设备 Key 检查 SQLite／WAL、备份、导出、同步、日志与诊断包。恢复或卸载后复查原版凭据仍可用。[系统凭据实现](../../src-tauri/src/onebridge/vault.rs) · [脱敏回归](../../src-tauri/src/onebridge/mod.rs)

## 桌面施工原型与新增交互

### 原生窗口

桌面启动、窗口重建和数据库恢复页都不会联网检查应用更新。即使以前开启过自动下载，常驻托盘时也没有更新定时任务。签名构建可在用户主动操作时使用 OneBridge 发布渠道。公开模型目录的同步独立运行。

[主窗口](../../src/components/OneBridgeWindow.tsx) 直接渲染「我的工具」「模型与价目」「扩展与技能」「用量与账单」。共享预览继续按锁定提交校验，桌面只引用其 Logo 和字体。四页共用页头，内容宽度上限为 900 像素。语言从账户菜单右侧选择，主题和头像在「设置 → 账户」中修改。右下角的在线咨询使用系统浏览器。登录、充值和查看配置使用同一层对话框。配置预览和复制提供完整的 OneBridge 配置模板，设备凭据使用占位符，保存操作才由 Rust 写入真实值。

[环境诊断和配置差异](../../src-tauri/src/onebridge/managed/diagnostics.rs) 只检查 PATH 和常见 shell 启动文件里的变量名，不执行脚本。差异使用接入前的原文件与接管写入逻辑计算，只返回发生变化的管理字段。旧值一律遮蔽，密钥用占位符表示。复制本机密钥时原生层先核对登录账号的活动绑定、安装标识和文件摘要，再写入系统剪贴板。用户复制后应留意系统剪贴板历史和跨设备共享。

[快捷指令](../../src/components/onebridge/Commands.tsx) 和[菜单栏](../../src/components/onebridge/Widget.tsx) 共用主窗口的模型选择逻辑。未接通时仅改变选择，已接通时更新本机配置。菜单栏只接收展示余额、工具与可选模型、外观和忙碌状态。打开时由主窗口刷新账户，鼠标悬停不会读取第三方额度。系统级快捷键由[原生入口](../../src-tauri/src/onebridge/shell.rs) 管理，注册冲突时保留原绑定，关闭时注销。昵称与头像按登录账号双向同步，本机只缓存已确认的资料，账户余额保留两位小数，悬停时显示六位。[设置面板](../../src/components/onebridge/Security.tsx) 中的登录启动选项以系统读回为准。

[账户同步与通知中心](account-sync.md) 说明双向资料读取、通知回执、余额阈值、手动检查版本和离线联测。点击外部、再次点击铃铛或按 Esc 可收起通知。菜单栏主面板在 macOS 上宽 244 个逻辑像素。

[头像](../../src/components/onebridge/Avatar.tsx) 只在本机解码 PNG、JPEG 与 WebP。居中裁切到 256 × 256 后按账户保存，不上传原图。三个[单色工具图标](../../src/components/onebridge/ToolIcon.tsx) 来自 [LobeHub Icons](https://github.com/lobehub/lobe-icons) 6.21.0，保留 MIT 许可，随应用构建。

侧栏使用未舍入的可用余额判断充值按钮颜色，低于 ¥10 显示暖赤陶色。[充值](../../src/components/onebridge/Billing.tsx) 按人民币 25、50、100、200、500、1000 元展示。只有账户接口返回金额完全匹配且支付方式可用的商品才可选。没有匹配商品时不推测商品 ID。桌面开票提示采用单笔实付满 200 元的口径。发布前需另行核对实际启用的商品以及网页开票判定，桌面改动不会更改服务端受理条件。

[扩展与技能](../../src/components/onebridge/Professional.tsx) 分别统计本机技能、MCP 服务和去重后的提示词。开关记住停用前的同步目标，按工具调整时只修改对应配置。通过提示词的「适用」入口编辑目标，写入前先确认。MCP 仅展示可执行文件，避免显示命令参数中的敏感信息。

[本机配置与快照](../../src-tauri/src/onebridge/managed/workspace.rs) 在写入前归档。会话和自备凭据保存在系统凭据库。历史文件加密保存在应用数据目录，归档的直连配置只记录原文件与模型，恢复时重新签发设备密钥。官方线路恢复接管前的原生配置。如果用户的原生文件已经指定了第三方服务，先核对该文件。Codex 的 MCP 和模型共用一个 TOML 文件，主动同步只将 MCP 表合入恢复记录。其他并发编辑会触发文件冲突保护。

离线验收使用隔离主目录、示例账户和本机回环服务。检查首屏三张工具卡及能力标签、通知读状态、头像裁切与恢复、登录和账号切换、批量接通部分失败后的重试、精确余额与小额消费、设备轮换和恢复确认、冲突态断开、三种扩展的目标工具和切换主题后的弹窗尺寸。使用本地回环响应验证近七日趋势、邀请链接和六档充值金额布局，无需创建订单。连接检查仅访问非计费接口。视觉验收在 Tauri 原生窗口进行，测试期间避免操作日常工具配置。

桌面端由 Rust 匿名读取 `GET /api/v1/public/models`。窗口与工具选择器共用内存中的人民币价目和 ETag。启动、手动刷新、每 10 分钟定时刷新和重新激活（距离上次拉取至少 5 分钟）均使用条件请求。`/api/v1/public/models/events` 通知目录版本变化时立即重读。下架时清除无效选择，目录为空时保留咨询入口。

使用 `python3 tools/onebridge/verify_contract.py --pinned-commit <服务端仓库>` 校验已提交的协议，再用该提交的 `deploy/onebridge-site/build-window.mjs` 生成临时窗口目录，通过 `python3 tools/onebridge/verify_window.py <服务端仓库> <生成目录>` 逐文件比对。
