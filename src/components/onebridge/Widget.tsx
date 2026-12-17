import { useState } from "react";
import { Check, ChevronDown, ExternalLink, Power } from "lucide-react";
import type { Tool } from "../OneBridgeExperience";
import { translate } from "./locale";

export type WidgetData = {
  balance: string | null;
  language: string;
  theme: string;
  busy: boolean;
  rows: Array<{
    tool: Tool;
    selected: string;
    options: Array<{ id: string; name: string }>;
  }>;
};
type Actions = {
  onChoose: (tool: Tool, model: string) => void;
  onShow: () => void;
  onQuit: () => void;
};

export function Widget({
  data,
  actions,
}: {
  data: WidgetData;
  actions?: Actions;
}) {
  const [active, setActive] = useState<Tool>();
  const t = (zh: string, en: string) => translate(data.language, zh, en);
  const labels = {
    claude_code: "Claude Code",
    codex_cli: "Codex",
    workbuddy: "WorkBuddy",
  };
  return (
    <div className="ob-v3 ob-widget">
      <div className="v-between">
        <strong>
          <img src="./window/brand.svg" width="19" alt="" />
          OneBridge
        </strong>
        <span>{data.balance ?? t("未登录", "Signed out")}</span>
      </div>
      {data.rows.map(({ tool, selected, options }) => (
        <div className="ob-widget-row" key={tool}>
          <button
            disabled={data.busy || !options.length}
            aria-expanded={active === tool}
            onClick={() => setActive(active === tool ? undefined : tool)}
          >
            <b>{labels[tool]}</b>
            <span>{options.find((x) => x.id === selected)?.name ?? "—"}</span>
            <ChevronDown size={14} />
          </button>
          {active === tool && (
            <div>
              {options.map((opt) => (
                <button
                  key={opt.id}
                  disabled={data.busy || !actions}
                  onClick={() => {
                    setActive(undefined);
                    if (opt.id !== selected) actions?.onChoose(tool, opt.id);
                  }}
                >
                  {opt.name}
                  {selected === opt.id && <Check size={14} />}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      <div className="v-between">
        <button disabled={!actions} onClick={actions?.onShow}>
          <ExternalLink size={14} />
          {t("打开主窗口", "Open window")}
        </button>
        <button disabled={!actions} onClick={actions?.onQuit}>
          <Power size={14} />
          {t("退出", "Quit")}
        </button>
      </div>
    </div>
  );
}
