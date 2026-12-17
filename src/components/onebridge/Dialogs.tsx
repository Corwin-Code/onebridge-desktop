import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState } from "react";
import { Copy, FolderOpen, X } from "lucide-react";
import { OneBridgeLogin } from "../OneBridgeLogin";
import {
  call,
  friendlyError,
  supportUrl,
  names,
  type Desktop,
  type Tool,
} from "../OneBridgeExperience";
import { Settings, restoreSnapshot } from "./Security";
import { Doctor, Palette, widgetData } from "./Commands";
import { Widget } from "./Widget";
import { Recharge } from "./Billing";
import { ExtensionForm, ProviderForm } from "./Professional";

type Change = { name: string; old: string | null; new: string | null };
function Diff({ d, tool, model }: { d: Desktop; tool: Tool; model?: string }) {
  const [rows, show] = useState<Change[]>();
  const [error, fail] = useState("");
  const { t } = d;
  const snapshot = d.workspace.snapshots?.find((s) => s.tool === tool);
  useEffect(() => {
    let active = true;
    show(undefined);
    fail("");
    if (model)
      void call<{ changes: Change[] }>("diff", { tool, model })
        .then((v) => {
          if (active) show(v.changes);
        })
        .catch((e) => {
          if (active) fail(friendlyError(e));
        });
    return () => {
      active = false;
    };
  }, [tool, model]);
  return (
    <>
      <p>
        {t(
          "接入前 → 接入后 · 仅列出有变化的字段，原值和密钥已隐藏。",
          "Before → After · Changed fields only. Original values and keys are hidden.",
        )}
      </p>
      {rows?.length ? (
        <pre className="v-config ob-diff" tabIndex={0}>
          {rows.map((row) => (
            <span key={row.name}>
              {row.old != null && (
                <del>
                  − {row.name} = {row.old}
                </del>
              )}
              {row.new != null && (
                <ins>
                  + {row.name} = {row.new}
                </ins>
              )}
            </span>
          ))}
        </pre>
      ) : (
        <p className="v-empty">
          {error ||
            (!model
              ? t("精选模型接入中", "Models coming soon")
              : rows
                ? t("没有变更", "No changes")
                : t("正在生成配置…", "Generating…"))}
        </p>
      )}
      <div className="v-between">
        <p>
          {snapshot
            ? new Date(snapshot.created).toLocaleString(d.prefs.language)
            : t("暂无快照", "No snapshots yet")}
        </p>
        <button
          className="v-btn"
          disabled={!snapshot || d.busy}
          onClick={() => snapshot && restoreSnapshot(d, snapshot)}
        >
          {t("回滚最近快照", "Restore latest snapshot")}
        </button>
      </div>
    </>
  );
}
function Preview({ d, tool }: { d: Desktop; tool: Tool }) {
  const { t } = d;
  const model = d.selected(tool)?.model_id;
  const [diff, switchView] = useState(false);
  const [text, setText] = useState("");
  const [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    setText("");
    fail("");
    if (model)
      void call<{ text: string }>("preview", { tool, model })
        .then((v) => {
          if (active) setText(v.text);
        })
        .catch((e) => {
          if (active) fail(friendlyError(e));
        });
    return () => {
      active = false;
    };
  }, [tool, model]);
  function write() {
    if (!d.signed) {
      d.open({ kind: "login", connect: [tool] });
      return;
    }
    if (!model) return;
    d.confirm(
      t("写入本机配置？", "Write local configuration?"),
      d.path(tool) +
        "\n" +
        t(
          "写入前会自动保存快照，专属设备密钥由应用安全填写。",
          "A snapshot is saved first. The app inserts your device key.",
        ),
      t("确认写入", "Write"),
      () => d.write(tool, model),
    );
  }
  return (
    <div className="v-form">
      <div className="ob-tabs">
        <button aria-pressed={!diff} onClick={() => switchView(false)}>
          {t("配置预览", "Configuration")}
        </button>
        <button aria-pressed={diff} onClick={() => switchView(true)}>
          {t("变更 Diff", "Changes")}
        </button>
      </div>
      {diff ? (
        <Diff d={d} tool={tool} model={model} />
      ) : (
        <>
          {text ? (
            <pre className="v-config" tabIndex={0}>
              {text}
            </pre>
          ) : (
            <p>
              {error ||
                (!model
                  ? t("精选模型接入中", "Models coming soon")
                  : t("正在生成配置…", "Generating…"))}
            </p>
          )}
          <p>
            {t(
              "此处展示 OneBridge 写入的完整配置模板。密钥已隐藏，写入时自动填充。",
              "Full OneBridge template. Keys are hidden and filled in automatically when applied.",
            )}
          </p>
          <div className="v-between">
            <div className="v-row">
              <button
                className="v-btn"
                disabled={!text || d.busy}
                onClick={() => void d.copy(text)}
              >
                <Copy />
                {t("一键复制配置", "Copy config")}
              </button>
              <button
                className="v-btn"
                disabled={d.busy}
                onClick={() =>
                  void d.run(async () => {
                    await call("reveal", { tool });
                  })
                }
              >
                <FolderOpen />
                {/Mac/i.test(navigator.platform)
                  ? t("在 Finder 中显示", "Show in Finder")
                  : t("显示文件位置", "Show in folder")}
              </button>
            </div>
            <button
              className="v-btn teal"
              disabled={!text || d.busy}
              onClick={write}
            >
              {d.managed(tool)
                ? t("覆盖配置", "Overwrite")
                : t("立即写入", "Apply now")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function Dialogs({ d }: { d: Desktop }) {
  const { modal: m, t } = d;
  if (!m) return null;
  const close = () => {
    if (!d.busy) {
      d.open(m.kind === "widget" ? { kind: "settings", tab: "desktop" } : null);
      d.notify("");
    }
  };
  const header = {
    login: d.signed
      ? t("切换 OneBridge 账号", "Switch OneBridge account")
      : t("登录 OneBridge", "Sign in to OneBridge"),
    config: m.kind === "config" ? d.path(m.tool) : "",
    settings: t("设置", "Settings"),
    widget: t("菜单栏预览", "Menu bar preview"),
    palette: t("快捷指令", "Commands"),
    doctor: t("环境诊断", "Diagnostics"),
    help: t("使用帮助", "Help"),
    recharge: t("人民币扫码充值", "Top up in CNY"),
    confirm: m.kind === "confirm" ? m.title : "",
    provider:
      m.kind === "provider"
        ? t("添加自备 Key", "Add a key") + " · " + names[m.tool]
        : "",
    mcp: t("新增 MCP 服务", "Add MCP server"),
    prompt: t("新增提示词模板", "New prompt template"),
  };
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="v-shade" />
        <Dialog.Content
          key={m.kind}
          className={"ob-v3 v-dialog " + m.kind}
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            if (m.kind === "login" || m.kind === "palette") {
              const input = (e.target as HTMLElement).querySelector("input");
              if (input) {
                e.preventDefault();
                input.focus();
              }
            }
          }}
        >
          {m.kind === "doctor" ? (
            <Doctor d={d} title={header.doctor} />
          ) : (
            <div className="v-between v-dialog-title">
              <Dialog.Title>
                {m.kind === "login" && (
                  <img alt="" width="20" height="20" src="./window/brand.svg" />
                )}
                {header[m.kind]}
                {m.kind === "config" && (
                  <span
                    className={
                      "v-pill " + (d.managed(m.tool) ? "positive" : "")
                    }
                  >
                    {d.managed(m.tool)
                      ? t("已写入", "Applied")
                      : t("待写入", "Preview")}
                  </span>
                )}
              </Dialog.Title>
              <Dialog.Close
                className="v-close"
                aria-label={t("关闭", "Close")}
                disabled={d.busy}
              >
                <X size={16} />
              </Dialog.Close>
            </div>
          )}
          {m.kind === "login" && (
            <OneBridgeLogin
              requiresSecondFactor={!!d.local?.requires_2fa}
              onLogin={() => void d.login()}
            />
          )}
          {m.kind === "palette" && <Palette d={d} />}
          {m.kind === "settings" && <Settings d={d} initial={m.tab} />}
          {m.kind === "widget" && <Widget data={widgetData(d)} />}
          {m.kind === "config" && <Preview d={d} tool={m.tool} />}
          {m.kind === "recharge" && <Recharge d={d} />}
          {m.kind === "provider" && <ProviderForm d={d} tool={m.tool} />}
          {(m.kind === "mcp" || m.kind === "prompt") && (
            <ExtensionForm d={d} mcp={m.kind === "mcp"} />
          )}
          {m.kind === "help" && (
            <div className="v-form">
              <b>{t("如何开始使用？", "Getting started")}</b>
              <p>
                {t(
                  "登录后为每个工具选择默认模型，点击接通并重新打开工具。未安装时也可提前写入配置。",
                  "Sign in, select a model and connect. Restart the tool. You can configure it before installation.",
                )}
              </p>
              <b>{t("如何恢复？", "Restoring settings")}</b>
              <p>
                {t(
                  "断开接管可恢复接通前的配置，也可以在「设置」中选择配置快照。测速不会调用模型。",
                  "Disconnect to restore the previous file or choose a snapshot in Settings. Connection checks do not call a model.",
                )}
              </p>
              <button
                className="v-btn teal"
                onClick={() => void d.web(supportUrl)}
              >
                {t("在线咨询", "Contact support")}
              </button>
            </div>
          )}
          {m.kind === "confirm" && (
            <div className="v-form">
              <p>{m.body}</p>
              <div className="v-row end">
                <button className="v-btn" disabled={d.busy} onClick={close}>
                  {t("取消", "Cancel")}
                </button>
                <button
                  className="v-btn teal"
                  disabled={d.busy}
                  onClick={() =>
                    void d.run(
                      async () => {
                        try {
                          await m.accept();
                          d.open(null);
                        } finally {
                          await d.refresh();
                        }
                      },
                      t("操作完成", "Done"),
                    )
                  }
                >
                  {m.label}
                </button>
              </div>
            </div>
          )}
          {d.message && (
            <div className="v-feedback" role="status">
              {d.message}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
