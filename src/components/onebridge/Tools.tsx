import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Cpu,
  FileCode2,
  LayoutGrid,
  RefreshCw,
  SquareTerminal,
  Zap,
} from "lucide-react";
import * as Select from "@radix-ui/react-select";
import {
  tools,
  names,
  price,
  type Desktop,
  type Tool,
} from "../OneBridgeExperience";
const icons = {
  claude_code: SquareTerminal,
  codex_cli: Cpu,
  workbuddy: LayoutGrid,
};
const installs = {
  claude_code: "npm install -g @anthropic-ai/claude-code",
  codex_cli: "npm install -g @openai/codex",
  workbuddy: "brew install --cask workbuddy",
};

function ToolCard({ d, tool }: { d: Desktop; tool: Tool }) {
  const { t, busy } = d;
  const Icon = icons[tool],
    model = d.selected(tool),
    connected = d.connected(tool),
    version = d.versions[tool];
  const label = t("默认模型", "Default model");
  const description = {
    claude_code: t(
      "原生 Messages 协议 · 粘性缓存已开启",
      "Native Messages · Sticky routing",
    ),
    codex_cli: t(
      "Responses 协议 · CLI 与桌面端共用配置",
      "Responses · Shared CLI and desktop settings",
    ),
    workbuddy: t(
      "标准 Chat Completions · 多模型统一配置",
      "Chat Completions · Shared model configuration",
    ),
  };
  return (
    <article className="v-card v-tool" aria-label={names[tool]}>
      <div className="v-between v-tool-head">
        <div className="v-tool-info">
          <div className={"v-icon " + tool}>
            <Icon size={20} />
          </div>
          <div>
            <div className="v-row">
              <h2>{names[tool]}</h2>
              <span className={"v-pill " + (connected ? "positive" : "")}>
                <i className="v-dot" />
                {connected
                  ? t("已接通", "Connected")
                  : t("待接通", "Not connected")}
              </span>
              {version ? (
                <span className="v-tag">
                  {t("本机", "Local")} v{version.replace(/^v/, "")}
                </span>
              ) : (
                <span className="v-tag orange">
                  {t("PATH 未检测到命令", "Command not found in PATH")}
                </span>
              )}
              {d.latency[tool] != null && (
                <span className="v-green v-mono">● {d.latency[tool]} ms</span>
              )}
            </div>
            <p>
              {version ? (
                description[tool]
              ) : (
                <>
                  {t(
                    "未在系统 PATH 中发现可执行文件，可先写入配置并在安装后生效",
                    "Configure now and use after installation",
                  )}{" "}
                  ·{" "}
                  <button
                    className="v-link"
                    onClick={() => void d.copy(installs[tool])}
                  >
                    {t("复制安装命令", "Copy install command")}
                  </button>
                </>
              )}
            </p>
            {d.workspace[tool]?.conflict && (
              <p className="v-orange">
                {t(
                  "配置已发生变化，请核对本机文件。",
                  "Configuration changed. Review the local file.",
                )}
              </p>
            )}
          </div>
        </div>
        <div className="v-row">
          <button
            className="v-btn soft"
            disabled={busy}
            onClick={() => d.ping(tool)}
          >
            {t("测试连通", "Test connection")}
          </button>
          <button
            className={"v-btn " + (d.managed(tool) ? "muted" : "teal")}
            disabled={busy || (!d.managed(tool) && !model)}
            onClick={() =>
              d.managed(tool) ? d.disconnect(tool) : void d.connect([tool])
            }
          >
            {d.managed(tool)
              ? t("断开接管", "Disconnect")
              : t("接通此工具", "Connect tool")}
          </button>
        </div>
      </div>
      <div className="v-tool-bottom">
        <div className="v-selection">
          <span>{label}</span>
          <Select.Root
            value={model?.model_id ?? ""}
            disabled={busy || !model}
            onValueChange={(v) => d.choose(tool, v)}
          >
            <Select.Trigger
              aria-label={names[tool] + " " + label}
              className="v-trigger"
            >
              <span>
                {model
                  ? model.display_name +
                    " · " +
                    t("入 ", "In ") +
                    price(model.input_price_cny) +
                    " / " +
                    t("出 ", "Out ") +
                    price(model.output_price_cny)
                  : t("精选模型接入中", "Models coming soon")}
              </span>
              <Select.Icon>
                <ChevronDown size={14} />
              </Select.Icon>
            </Select.Trigger>
            <Select.Portal>
              <Select.Content
                className="ob-v3 v-options"
                position="popper"
                sideOffset={4}
                collisionPadding={10}
              >
                <Select.Viewport>
                  {d.models(tool).map((m) => (
                    <Select.Item
                      key={m.model_id}
                      value={m.model_id}
                      className="v-option"
                    >
                      <Select.ItemText>{m.display_name}</Select.ItemText>
                      <small>
                        {t("入 ", "In ")}
                        {price(m.input_price_cny)} · {t("出 ", "Out ")}
                        {price(m.output_price_cny)} · {t("缓读 ", "Cached ")}
                        {price(m.cache_read_price_cny)}
                      </small>
                    </Select.Item>
                  ))}
                </Select.Viewport>
              </Select.Content>
            </Select.Portal>
          </Select.Root>
          {model && (
            <span className="v-green v-mono">
              {t("缓读 ", "Cached ")}
              {price(model.cache_read_price_cny)}/1M
            </span>
          )}
        </div>
        <div className="v-file">
          <code title={d.path(tool)}>{d.path(tool)}</code>
          <button
            className="v-link"
            onClick={() => d.open({ kind: "config", tool })}
          >
            <FileCode2 size={14} />
            {t("查看配置", "View config")}
          </button>
        </div>
      </div>
    </article>
  );
}

export function Tools({ d }: { d: Desktop }) {
  const { t, catalog } = d;
  const all = d.count === 3;
  const cents = d.session.summary?.available_units;
  return (
    <>
      {d.signed && cents != null && BigInt(cents) < 100000000n && (
        <div className="v-warning">
          {t(
            "余额偏低，请及时充值以免影响使用。",
            "Low balance. Top up to continue using your tools.",
          )}
          <button
            className="v-link"
            onClick={() => d.open({ kind: "recharge" })}
          >
            {t("扫码充值", "Top up")}
          </button>
        </div>
      )}
      <div className="v-card v-bar v-between">
        <div>
          <div className="v-row">
            <h1>{t("我的 CLI 工具", "My CLI tools")}</h1>
            <span className={"v-pill " + (all ? "positive" : "")}>
              {t("已接通", "Connected")} {d.count} / 3
            </span>
          </div>
          <p>
            {d.signed
              ? t(
                  "修改默认模型后将自动写入本机原生配置文件，退出桌面端后终端依然直连生效。",
                  "Changes apply to connected tools and remain in effect when you quit.",
                )
              : t(
                  "请先登录 OneBridge 账号，即可安全写入本机专属设备密钥并直连全部终端工具。",
                  "Sign in to securely configure your local tools.",
                )}
          </p>
        </div>
        <div className="v-row">
          <button
            className="v-btn canvas"
            disabled={d.busy}
            onClick={() =>
              void d.run(
                async () => {
                  await d.scan();
                  await d.refresh();
                },
                t("环境检测完成", "Environment checked"),
              )
            }
          >
            <RefreshCw />
            {t("检测环境", "Scan environment")}
          </button>
          <button
            className={"v-btn " + (all ? "muted" : "teal")}
            disabled={d.busy || (!catalog?.items.length && d.signed)}
            onClick={() => void d.connect([...tools])}
          >
            {all ? <CheckCircle2 /> : <Zap />}
            {!d.signed
              ? t("登录并一键接通", "Sign in & connect")
              : all
                ? t("重新同步全部配置", "Resync all")
                : t("一键接通全部工具", "Connect all tools")}
          </button>
        </div>
      </div>
      <div className="v-stack">
        {tools.map((tool) => (
          <ToolCard key={tool} d={d} tool={tool} />
        ))}
      </div>
      <div className="v-between v-summary">
        <span>
          {catalog ? (
            <>
              {t("当前已同步官方价目表", "Official prices")}{" "}
              <strong className="v-mono">v{catalog.catalog_version}</strong>{" "}
              {t(
                "（" + catalog.items.length + " 款模型 · 实时生效）",
                "(" + catalog.items.length + " models · live)",
              )}
            </>
          ) : (
            t("正在同步官方价目表", "Refreshing prices")
          )}
        </span>
        <button className="v-link" onClick={() => d.navigate("billing")}>
          {t("查看完整模型单价与消费账单", "See all prices and bills")}
          <ArrowRight size={14} />
        </button>
      </div>
    </>
  );
}
