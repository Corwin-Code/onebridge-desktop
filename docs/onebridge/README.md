# OneBridge 桌面工程交接

桌面候选版的构建、契约锁和真机验收入口见[邀请试点桌面发行](invitation-build.md)。

当前候选版使用 Tauri、Rust、React 和 TypeScript。托管工具包括 Claude Code、Codex（CLI 与桌面端）和 WorkBuddy。桌面负责原生配置、扫码和查看最近用量，完整账务与管理操作由 Web 控制台承载。[全局架构](https://github.com/Corwin-Code/onebridge-server/blob/main/docs/onebridge/onebridge_v1_architecture.md)

## 服务端契约

基础控制面使用 draft.2，桌面认证使用 draft.3，三工具通过 `OneBridge-Contract: 0.1.0-draft.4` 协商。公开目录使用 model_catalog 1.1.0。四个 OpenAPI 3.1.1 快照的提交、路径和摘要由契约锁固定。WorkBuddy 向其原生 Chat Completions 入口发送请求，再由网关转换为 Responses。[契约锁](../../contracts/onebridge/lock.json) · [服务端交接与协议测试](https://github.com/Corwin-Code/onebridge-server/blob/main/docs/onebridge/README.md)

## 改动入口与 PR 4 验收

| 入口 | 设计约束与验证方法 |
| --- | --- |
| [应用标识](../../src-tauri/tauri.conf.json) · [数据目录](../../src-tauri/src/config.rs) · [深链](../../src-tauri/src/deeplink/) | 为 OneBridge 分配独立的应用标识、深链、数据与同步目录、SQLite、钥匙串命名空间、更新源和签名信任。在已安装原版的机器上并排安装，验证两个版本分别读写自己的数据、接收自己的更新。 |
| [应用视图](../../src/App.tsx) · [Provider 切换](../../src-tauri/src/services/provider/mod.rs) | `experienceMode` 取 `simple` 或 `professional`。模式只影响可见功能，复用同一 Provider、托盘事件与接管状态。切换两次后核对活动 Provider、CLI 文件以及专业版的 MCP、Skills 和 Prompts。 |
| [Claude 配置](../../src-tauri/src/live/project/claude.rs) · [Codex 配置](../../src-tauri/src/live/project/codex.rs) | 用户会话和刷新令牌进系统钥匙串。每个工具使用独立可撤销设备 Key，Rust 短时注入原生文件。Claude Code 走 Messages，Codex 使用独立 provider、`wire_api = "responses"` 并保留原有官方登录。退出桌面，在新终端用两个 CLI 各做一次工具往返。 |
| [现有配置写入和备份](../../src-tauri/src/live/engine.rs) · [SQLite 备份与导出](../../src-tauri/src/database/backup.rs) | 接管或恢复前比对文件摘要，外部工具已改写时提示用户选择。原生配置及临时文件在 Unix 用 `0600`，Windows 用当前用户 ACL。应用数据只保留绑定 ID、掩码和模板，使用合成 Key 检查 SQLite/WAL、备份、导出、同步、日志与诊断包。 |

**设备恢复。** 重装或从脱敏备份恢复时，先按已登录用户查询设备列表。主动轮换使用当前 `expected_binding_id` 和幂等键。界面依据服务端返回值展示绑定状态。运维可通过认证边缘接口验证实际 Key。真实用户凭据只参与本地原生配置及其授权请求。

**充值与账单。** 由 `qr_payload` 在本地制码，轮询自己的订单，在已付款待入账和已到账两种状态显示不同提示。所有服务额度按 CNY 的整数字符串精确解析，¥1 对应 `100000000` 单位。已知零和未知分别显示，覆盖今日消费、缓存节省、token 读写及 TTFT。体检与复制请求 ID 为 V1 范围，服务端诊断码上报排入 V1.5。

## 本地开发

从仓库根目录开始。本地 Node 由 `.node-version` 固定为 22.12.0，`package.json` 的 `packageManager` 固定 pnpm 10.12.3，Rust 工具链由 `rust-toolchain.toml` 指定为 1.95。安装依赖前核对 `node --version` 和 `pnpm --version`。复现 GitHub 前端作业时使用工作流指定的 Node 20。运行桌面需要 Tauri 对应平台的系统依赖。[工程配置](../../package.json) · [三平台 CI](../../.github/workflows/ci.yml)

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test:unit
```

界面开发使用 `pnpm dev:renderer`。原生应用使用独立的 OneBridge 数据目录和钥匙串。两种 CLI 的真实配置属于用户，联调使用独立系统测试账户运行 `pnpm dev`，并核对数据库及 CLI 文件的实际路径。Rust 侧按 CI 安装平台依赖与 cargo-nextest 后运行 `cargo nextest run --manifest-path src-tauri/Cargo.toml --profile ci`。[Provider 用例](../../src-tauri/tests/integration/provider_service.rs) · [Codex 配置用例](../../src-tauri/tests/integration/golden/codex_red_lines.rs)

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

- **原项目与双平台 CI。** 核对 `CI gate` 汇总的实际执行作业，并检查 `verify (macos-15-intel)` 和 `verify (windows-2022)` 都完成了原生与前端测试。记录 Provider 切换、备份和更新器所受的影响。路径过滤跳过的相关用例须在同一候选提交补跑。[原项目 CI](../../.github/workflows/ci.yml) · [双平台专项](../../.github/workflows/onebridge-candidate.yml)
- **配置原子写入与按字段恢复。** 在隔离的测试账户接管 Claude 和 Codex，模拟写入失败，检查原配置完整可读。接管后修改一个非托管字段，恢复时应保留用户改动、还原托管字段。用户改动过托管字段时应报告冲突并保留文件。当前托管适配器按整份文件摘要判定冲突，已有整文件回滚用例。按字段恢复须单独记录实测结果，缺覆盖时在同步 PR 标明缺口。[托管写入与恢复实现](../../src-tauri/src/onebridge/managed.rs)
- **钥匙串隔离与脱敏。** 在 macOS 钥匙串和 Windows 凭据管理器分别验证 OneBridge 与 CC-Switch 的凭据命名空间，用合成设备 Key 检查 SQLite／WAL、备份、导出、同步、日志与诊断包。恢复或卸载后复查原版凭据仍可用。[系统凭据实现](../../src-tauri/src/onebridge/vault.rs) · [脱敏回归](../../src-tauri/src/onebridge/mod.rs)

## 桌面施工原型与新增交互

登录、顶栏外观、三工具接入及原型摘要见 [PR 4 增量实施计划](pr4-implementation.md)。窗口使用实际控制面响应。

桌面端由 Rust 匿名读取 `GET /api/v1/public/models`。窗口与工具选择器共用内存中的人民币价目和 ETag。启动、手动刷新、每 10 分钟定时刷新和重新激活（距离上次拉取至少 5 分钟）均使用条件请求。`/api/v1/public/models/events` 通知目录版本变化时立即重读。下架时清除无效选择，目录为空时保留咨询入口。

使用 `python3 tools/onebridge/verify_contract.py --pinned-commit <服务端仓库>` 校验已提交的协议，再用该提交的 `deploy/onebridge-site/build-window.mjs` 生成临时窗口目录，通过 `python3 tools/onebridge/verify_window.py <服务端仓库> <生成目录>` 逐文件比对。
