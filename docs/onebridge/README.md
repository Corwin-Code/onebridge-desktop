# OneBridge 桌面工程交接

桌面候选版的构建、契约锁和真机验收入口见[邀请试点桌面发行](invitation-build.md)。

当前候选分支基于 CC Switch 的 Tauri、Rust、React、TypeScript 代码，已接入独立应用、双模式和托管设备。首发覆盖 Claude Code 和 Codex CLI。桌面负责接入、扫码和查看最近用量，完整账务与管理操作由服务端 Web 控制台承载。[全局架构](https://github.com/Corwin-Code/onebridge-server/blob/main/docs/onebridge/onebridge_v1_architecture.md)

## 服务端契约

对接版本为 OpenAPI 3.1.1 的 `0.1.0-draft.2`，服务端文件 SHA-256 为 `a09daac48c63998fb9013c06ee2eef4f6c8297aab679a44102265fa9116a961b`。联调与生成类型时从固定快照读取 JSON，升级时同时记录新摘要。控制面字段、示例和错误码由服务端维护。[固定版本的契约 JSON](https://github.com/Corwin-Code/onebridge-server/blob/08487ecfc5f7ed969afe02c7c4ba894ab9ead73c/contracts/onebridge/v1/openapi.json) · [服务端交接与协议测试](https://github.com/Corwin-Code/onebridge-server/blob/main/docs/onebridge/README.md)

## 改动入口与 PR 4 验收

| 入口 | 设计约束与验证方法 |
| --- | --- |
| [应用标识](../../src-tauri/tauri.conf.json) · [数据目录](../../src-tauri/src/config.rs) · [深链](../../src-tauri/src/deeplink/) | 为 OneBridge 分配独立的应用标识、深链、数据与同步目录、SQLite、钥匙串命名空间、更新源和签名信任。在已安装原版的机器上并排安装，验证两个版本分别读写自己的数据、接收自己的更新。 |
| [应用视图](../../src/App.tsx) · [Provider 切换](../../src-tauri/src/services/provider/mod.rs) | `experienceMode` 取 `simple` 或 `professional`。模式只影响可见功能，复用同一 Provider、托盘事件与接管状态。切换两次后核对活动 Provider、CLI 文件以及专业版的 MCP、Skills 和 Prompts。 |
| [Claude 配置](../../src-tauri/src/live/project/claude.rs) · [Codex 配置](../../src-tauri/src/live/project/codex.rs) | 用户会话和刷新令牌进系统钥匙串。每个工具使用独立可撤销设备 Key，Rust 短时注入原生文件。Claude Code 走 Messages，Codex 使用独立 provider、`wire_api = "responses"` 并保留原有官方登录。退出桌面，在新终端用两个 CLI 各做一次工具往返。 |
| [现有配置写入和备份](../../src-tauri/src/live/engine.rs) · [SQLite 备份与导出](../../src-tauri/src/database/backup.rs) | 接管或恢复前比对文件摘要，外部工具已改写时提示用户选择。原生配置及临时文件在 Unix 用 `0600`，Windows 用当前用户 ACL。应用数据只保留绑定 ID、掩码和模板，使用合成 Key 检查 SQLite/WAL、备份、导出、同步、日志与诊断包。 |

**设备恢复。** 重装或从脱敏备份恢复时，先按已登录用户查询设备列表。主动轮换使用当前 `expected_binding_id` 和幂等键。只知道绑定 ID 时只能展示服务端绑定状态，要显示“本机 Key 有效”，须以当前会话和实际 Key 完成免费 ping。真实用户凭据只参与本地原生配置及其授权请求。

**充值与账单。** 由 `qr_payload` 在本地制码，轮询自己的订单，在已付款待入账和已到账两种状态显示不同提示。所有服务额度按 CNY 的整数字符串精确解析，¥1 对应 `100000000` 单位。已知零和未知分别显示，覆盖今日消费、缓存节省、token 读写及 TTFT。体检与复制请求 ID 为 V1 范围，服务端诊断码上报排入 V1.5。

## 本地开发与上游同步

从仓库根目录开始。本地 Node 由 `.node-version` 固定为 22.12.0，`package.json` 的 `packageManager` 固定 pnpm 10.12.3，Rust 工具链由 `rust-toolchain.toml` 指定为 1.95。安装依赖前核对 `node --version` 和 `pnpm --version`。复现 GitHub 前端作业时使用工作流指定的 Node 20。运行桌面需要 Tauri 对应平台的系统依赖。[工程配置](../../package.json) · [三平台 CI](../../.github/workflows/ci.yml)

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test:unit
```

界面开发使用 `pnpm dev:renderer`。原生应用使用独立的 OneBridge 数据目录和钥匙串。两种 CLI 的真实配置属于用户，联调使用独立系统测试账户运行 `pnpm dev`，并核对数据库及 CLI 文件的实际路径。Rust 侧按 CI 安装平台依赖与 cargo-nextest 后运行 `cargo nextest run --manifest-path src-tauri/Cargo.toml --profile ci`。[Provider 用例](../../src-tauri/tests/integration/provider_service.rs) · [Codex 配置用例](../../src-tauri/tests/integration/golden/codex_red_lines.rs)

`origin` 指向 OneBridge，初次克隆后若缺少 `upstream`，执行 `git remote add upstream https://github.com/farion1231/cc-switch.git`。在同步分支合入选定的上游提交，记录上游 SHA、候选提交 SHA 和实际执行的 CI 作业。每次同步在同一候选提交运行原项目测试，PR 4 接入后还要运行上表的 OneBridge 专项回归。涉及 Windows 文件权限、macOS 钥匙串或升级器的变更需在对应平台验收。

## 桌面施工原型与新增交互

登录、顶栏外观、双工具接入及原型摘要见 [PR 4 增量实施计划](pr4-implementation.md)。原型的演示数据由真实的控制面响应替换。
