import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowUpRight,
  CornerDownLeft,
  Search,
  Check,
  RefreshCw,
  X,
  Copy,
} from "lucide-react";
import {
  type Desktop,
  type Tool,
  call,
  compact,
  tools,
  formatUnits,
  friendlyError,
} from "../OneBridgeExperience";
import { type WidgetData } from "./Widget";
import { shell, commandKey, isMac } from "./Preferences";
import { installs } from "./Tools";

export function widgetData(d: Desktop): WidgetData {
  return {
    balance: d.signed
      ? formatUnits(d.session.summary?.available_units, "balance")
      : null,
    language: d.prefs.language,
    theme: d.prefs.theme,
    busy: d.busy,
    rows: tools.map((tool) => ({
      tool,
      selected: d.selected(tool)?.model_id ?? "",
      options: d
        .models(tool)
        .map((m) => ({ id: m.model_id, name: m.display_name })),
    })),
  };
}

export function useCommands(d: Desktop) {
  const current = useRef(d);
  current.current = d;
  const payload = JSON.stringify(widgetData(d));
  useEffect(() => {
    void shell("publish", { widget: JSON.parse(payload) }).catch(() => {});
  }, [payload]);
  useEffect(() => {
    function open(kind: "settings" | "palette") {
      const state = current.current;
      if (state.busy || (state.modal && state.modal.kind !== kind)) return;
      state.open({ kind });
    }
    function key(e: KeyboardEvent) {
      if (e.repeat || e.isComposing || e.defaultPrevented) return;
      // The palette can receive Escape before the portal registers its dismiss handler.
      if (
        e.key === "Escape" &&
        current.current.modal?.kind === "palette" &&
        !current.current.busy
      ) {
        e.preventDefault();
        current.current.open(null);
        current.current.notify("");
        return;
      }
      if (commandKey(e, current.current.prefs.shortcut)) {
        e.preventDefault();
        open("palette");
      } else if (
        (isMac ? e.metaKey : e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key === ","
      ) {
        e.preventDefault();
        open("settings");
      }
    }
    window.addEventListener("keydown", key);
    const listeners = [
      listen("onebridge-wallet", () => {
        const state = current.current;
        if (state.signed && !state.busy) void state.refresh();
      }),
      listen("onebridge-palette", () => {
        if (current.current.prefs.shortcut !== "off") open("palette");
      }),
      listen<{ tool: Tool; model: string }>(
        "onebridge-pick",
        ({ payload: { tool, model } }) => {
          const state = current.current;
          if (
            !state.busy &&
            tools.includes(tool) &&
            state.models(tool).some((m) => m.model_id === model)
          )
            state.choose(tool, model);
        },
      ),
    ];
    return () => {
      window.removeEventListener("keydown", key);
      for (const off of listeners) void off.then((fn) => fn()).catch(() => {});
    };
  }, []);
}

export function Palette({ d }: { d: Desktop }) {
  const { t } = d;
  const [query, setQuery] = useState("");
  const [index, select] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const rows = [
    ...(
      [
        ["tools", t("我的工具", "My tools")],
        ["models", t("模型与价目", "Models & prices")],
        ["extensions", t("扩展与技能", "Extensions")],
        ["billing", t("用量与账单", "Usage & billing")],
      ] as const
    ).map(([id, title]) => ({
      title,
      group: t("前往", "Go to"),
      run: () => d.navigate(id),
    })),
    {
      title: t("设置", "Settings"),
      group: "OneBridge",
      run: () => d.open({ kind: "settings" }),
    },
    {
      title: t("环境诊断", "Diagnostics"),
      group: "OneBridge",
      run: () => d.open({ kind: "doctor" }),
    },
    ...tools.flatMap((tool) =>
      d.models(tool).map((m) => ({
        title: m.display_name,
        group: compact[tool],
        hint: m.model_id,
        chosen: d.selected(tool)?.model_id === m.model_id,
        run: () => {
          if (d.selected(tool)?.model_id !== m.model_id)
            d.choose(tool, m.model_id);
        },
      })),
    ),
  ].filter((row) =>
    query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((part) =>
        (row.group + " " + row.title + " " + ("hint" in row ? row.hint : ""))
          .toLowerCase()
          .includes(part),
      ),
  );
  const position = Math.min(index, rows.length - 1);
  function execute(i: number) {
    if (!rows[i]) return;
    d.open(null);
    rows[i].run();
  }
  useEffect(() => {
    list.current?.children[position]?.scrollIntoView?.({ block: "nearest" });
  }, [position]);
  return (
    <div className="ob-commands">
      <label>
        <Search size={19} />
        <input
          role="combobox"
          aria-label={t("快捷指令", "Commands")}
          aria-expanded
          aria-controls="commands"
          aria-activedescendant={position >= 0 ? "cmd-" + position : undefined}
          placeholder={t(
            "搜索页面、工具或模型…",
            "Find a page, tool or model…",
          )}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            select(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !rows.length) return;
            if (["ArrowDown", "ArrowUp"].includes(e.key)) {
              e.preventDefault();
              select(
                (position + (e.key === "ArrowDown" ? 1 : -1) + rows.length) %
                  rows.length,
              );
            }
            if (e.key === "Enter") {
              e.preventDefault();
              execute(position);
            }
          }}
        />
      </label>
      <div ref={list} id="commands" role="listbox">
        {rows.map((row, i) => (
          <button
            role="option"
            id={"cmd-" + i}
            tabIndex={-1}
            key={i}
            aria-selected={position === i}
            onMouseMove={() => select(i)}
            onClick={() => execute(i)}
          >
            <small>{row.group}</small>
            {row.title}
            {"chosen" in row && row.chosen === true && <Check size={14} />}
            {i === position ? (
              <CornerDownLeft size={14} />
            ) : (
              <ArrowUpRight size={14} />
            )}
          </button>
        ))}
      </div>
      {!rows.length && (
        <p className="v-empty">{t("没有匹配的指令", "No matching commands")}</p>
      )}
      <p>
        ↑ ↓ {t("选择", "Select")}　↵ {t("执行", "Run")}　Esc{" "}
        {t("关闭", "Close")}
      </p>
    </div>
  );
}

type Report = {
  path: Record<Tool, boolean>;
  issues: Array<{ name: string; source: string }>;
};
export function Doctor({ d, title }: { d: Desktop; title: string }) {
  const { t, setEnvironmentIssues } = d;
  const [report, show] = useState<Report>();
  const [round, scan] = useState(0);
  const [checkedAt, stamp] = useState<Date>();
  const [error, fail] = useState("");
  const [recent, markRecent] = useState(false);
  const [busy, checking] = useState(true);
  useEffect(() => {
    let live = true;
    fail("");
    checking(true);
    void call<Report>("doctor")
      .then((result) => {
        if (!live) return;
        show(result);
        setEnvironmentIssues(result.issues.length > 0);
      })
      .catch((e) => {
        if (live) {
          show(undefined);
          fail(friendlyError(e));
        }
      })
      .finally(() => {
        if (live) {
          stamp(new Date());
          markRecent(true);
          checking(false);
        }
      });
    return () => {
      live = false;
    };
  }, [round, setEnvironmentIssues]);
  useEffect(() => {
    if (!checkedAt) return;
    const timer = window.setTimeout(() => markRecent(false), 60_000);
    return () => window.clearTimeout(timer);
  }, [checkedAt]);
  const warning =
    !!report &&
    (report.issues.length > 0 || tools.some((k) => !report.path[k]));
  const state = busy
    ? t("检测中…", "Checking…")
    : error
      ? t("检测失败", "Failed")
      : warning
        ? t("需留意", "Review")
        : t("正常", "Healthy");
  return (
    <>
      <div className="v-between v-dialog-title">
        <Dialog.Title>
          {title}
          <span
            role="status"
            className={
              "v-pill " + (busy ? "" : warning || error ? "orange" : "positive")
            }
          >
            {state}
          </span>
        </Dialog.Title>
        <div className="ob-doctor-actions">
          <button
            className="v-link"
            disabled={busy}
            onClick={() => scan((n) => n + 1)}
          >
            <RefreshCw
              key={round}
              className={round ? "ob-spin" : undefined}
              size={14}
            />
            {t("重新检测", "Rescan")}
          </button>
          <Dialog.Close className="v-close" aria-label={t("关闭", "Close")}>
            <X size={16} />
          </Dialog.Close>
        </div>
      </div>
      <div className="v-stack ob-doctor">
        {!report ? (
          <p>{error || t("检测中…", "Checking…")}</p>
        ) : (
          <>
            <h3>{t("工具路径", "Tool paths")}</h3>
            {tools.map((tool) => (
              <div className="ob-line" key={tool}>
                <b>{compact[tool]}</b>
                {report.path[tool] ? (
                  <span className="v-green">✓ PATH</span>
                ) : (
                  <>
                    <span>{t("PATH 未找到", "Missing from PATH")}</span>
                    <button
                      className="v-link"
                      title={installs[tool]}
                      onClick={() => void d.copy(installs[tool])}
                    >
                      <Copy size={14} />
                      {t("复制安装命令", "Copy install command")}
                    </button>
                  </>
                )}
              </div>
            ))}
            {tools.some((k) => !report.path[k]) && (
              <p>
                {t(
                  "已安装时，请将可执行文件所在目录加入 PATH 后重新打开 OneBridge。",
                  "If already installed, add its directory to PATH and reopen OneBridge.",
                )}
              </p>
            )}
            <h3>{t("可能冲突的环境变量", "Possible conflicts")}</h3>
            {report.issues.length ? (
              <>
                {report.issues.map(({ source, name }, i) => (
                  <div key={i} className="ob-line">
                    <code>{name}</code>
                    <span>
                      {source === "env"
                        ? t("当前环境", "Current environment")
                        : source}
                    </span>
                    <button
                      className="v-link"
                      onClick={() => void d.copy("unset " + name)}
                    >
                      {t("复制清理命令", "Copy unset command")}
                    </button>
                  </div>
                ))}
                <p>
                  {t(
                    "请先确认用途。unset 仅对当前终端生效，永久移除需注释对应启动文件中的赋值并重启工具。",
                    "Review each variable first. unset only affects this shell. For a permanent change, comment out the assignment and restart the tool.",
                  )}
                </p>
              </>
            ) : (
              <p className="v-green">
                {t("未发现常见冲突", "No common conflicts found")}
              </p>
            )}
          </>
        )}
      </div>
      <footer className="ob-doctor-note">
        <span>
          {t(
            "仅检查变量名与 PATH，不改动本地文件",
            "Checks variable names and PATH only. No files are changed.",
          )}
        </span>
        {checkedAt && !busy && (
          <time
            dateTime={checkedAt.toISOString()}
            title={checkedAt.toLocaleString(d.prefs.language)}
          >
            {recent
              ? t("刚刚检测", "Just checked")
              : checkedAt.toLocaleTimeString(d.prefs.language, {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
          </time>
        )}
      </footer>
    </>
  );
}
