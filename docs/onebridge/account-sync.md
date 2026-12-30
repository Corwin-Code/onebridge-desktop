# 账户同步与通知中心

桌面端依赖 [PR #32](https://github.com/Corwin-Code/onebridge-server/pull/32) 的账户接口。[契约锁](../../contracts/onebridge/lock.json) 固定服务端提交与五份 OpenAPI 的 SHA-256。发布前先确认服务端已提供这些接口。账户功能独立于设备接管，使用用户会话，不读取设备密钥。

## 资料

- 登录和打开账户设置时从 `GET /api/v1/client/account/profile` 读取昵称及头像。重新激活窗口及可见时每十分钟通过 `GET /api/v1/auth/me` 同步。被动读取资料和通知都不会交换过期令牌或延长闲置会话。断网时沿用该账号最近确认的资料。
- 昵称失焦或回车后提交，头像居中裁切为 256 × 256，编码后上限 100 KiB。每次 `PATCH` 仅传改动字段。恢复默认头像发送 `{"avatar": null}`。成功后才更新缓存，旧请求不能覆盖新的编辑或其他账号的界面。
- 设备接管仍使用 `GET /api/v1/client/profile`，契约版本为 `0.1.0-draft.6`。切换账户后排队的旧操作会在原生层校验当前会话。

## 通知与版本

- `GET /api/v1/client/notifications` 返回公告、模型、余额和新版消息。金额用整数比较，可用额度低于 ¥10 才提醒。打开铃铛、可见窗口定时刷新、账户余额或目录版本改变时读回。通知按纯文本展示，链接仅来自本地固定操作。
- 单条已读、全部已读和清空分别使用 `POST /{id}/read`、`POST /read-all`、`DELETE`，都附带与列表相同的 `desktop_version`。清空只对当前用户隐藏。服务端空集合优先于本机提醒。本机诊断事件和离线提示独立处理。
- [版本常量](../../src-tauri/src/onebridge/control/account.rs) 从 Cargo 读取桌面产品版本，首个公开版为 `1.0.0`。设备接管协议独立版本化。仅手动检查才访问免登录的 `GET /api/v1/public/desktop-version`。原生层比较语义版本并校验固定的 [官网下载地址](https://onebridge.site/downloads)。没有第三方更新服务、自动安装或后台下载。

## 离线验收

1. 用 `python3 tools/onebridge/verify_contract.py --pinned-commit ../onebridge-server` 核对固定提交。运行 `pnpm test:unit tests/components/OneBridgeAccount.test.tsx tests/components/OneBridgeWindow.test.tsx tests/components/OneBridgeStartup.test.tsx tests/contexts/UpdateContext.autoUpdate.test.tsx` 和 `cargo nextest run --manifest-path src-tauri/Cargo.toml -E 'test(onebridge::control::account)'`。
2. 在回环服务和隔离测试账号下，从网页端更改昵称与头像后激活桌面窗口，反向操作后检查网页端。覆盖恢复默认、账号切换、慢响应、离线和失败重试。
3. 对比 ¥9.99 与 ¥10 的通知集合，检查单条已读、全部已读、清空及另一会话回读。断开版本服务后确认没有外部回退。用合成新版本验证更新说明及官网按钮，避免真实下载或调用模型。
