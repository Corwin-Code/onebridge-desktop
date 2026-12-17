import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Blocks,
  ChevronRight,
  CircleHelp,
  ExternalLink,
  Layers,
  LogOut,
  Search,
  Settings2,
  Terminal,
  User,
  Wallet,
} from "lucide-react";
import {
  formatUnits,
  useDesktop,
  type Page,
  type Desktop,
} from "./OneBridgeExperience";
import { Tools } from "./onebridge/Tools";
import { Billing, Prices } from "./onebridge/Billing";
import { Providers, Extensions } from "./onebridge/Professional";
import { Dialogs } from "./onebridge/Dialogs";
import { isMac, keyText } from "./onebridge/Preferences";
import { useCommands } from "./onebridge/Commands";
import "./OneBridgeWindow.css";
import "./onebridge/Workspace.css";

function Profile({ d }: { d: Desktop }) {
  const { prefs, t, signed } = d;
  const [show, toggle] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!show) return;
    const dismiss = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) toggle(false);
    };
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        toggle(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", close);
    };
  }, [show]);
  useEffect(() => {
    if (d.modal || !signed) toggle(false);
  }, [d.modal, signed]);
  const balance = d.session.summary?.available_units;
  const precise = formatUnits(balance, "precision");
  const settings = t("设置", "Settings");
  if (!signed)
    return (
      <div className="ob-profile ob-guest">
        <button className="v-btn" onClick={() => d.open({ kind: "login" })}>
          <User />
          {t("登录", "Sign in")}
        </button>
        <button
          className="v-btn plain"
          aria-label={settings}
          title={settings}
          onClick={() => d.open({ kind: "settings" })}
        >
          <Settings2 />
        </button>
      </div>
    );
  return (
    <div className="ob-profile" ref={box}>
      <button
        className="ob-user"
        aria-label={t("我的账户", "My account")}
        aria-expanded={show}
        ref={trigger}
        onClick={() => toggle(!show)}
      >
        <span className="ob-face" style={{ background: prefs.user.color }}>
          {prefs.initials}
        </span>
        <span className="ob-name">
          <b>{prefs.name}</b>
          <span title={precise} data-tip={precise}>
            {formatUnits(balance, "balance")}
          </span>
        </span>
        <ChevronRight size={14} />
      </button>
      {show && (
        <div className="ob-pop" onClick={() => toggle(false)}>
          <small title={d.local?.email}>{d.local?.email}</small>
          <hr />
          <button onClick={() => d.open({ kind: "settings" })}>
            <Settings2 />
            {settings}
            <kbd>{isMac ? "⌘," : "Ctrl+,"}</kbd>
          </button>
          <button onClick={() => d.open({ kind: "help" })}>
            <CircleHelp />
            {t("帮助", "Help")}
            <ChevronRight />
          </button>
          <hr />
          <button onClick={() => void d.web()}>
            <ExternalLink />
            {t("网页控制台", "Web console")}
            <span>↗</span>
          </button>
          <hr />
          <button disabled={d.busy} onClick={() => void d.run(d.logout)}>
            <LogOut />
            {t("退出登录", "Sign out")}
          </button>
        </div>
      )}
    </div>
  );
}

function Models({ d }: { d: Desktop }) {
  const [routes, show] = useState(false);
  const { t } = d;
  return (
    <>
      {d.pro && (
        <div className="ob-tabs">
          <button aria-pressed={!routes} onClick={() => show(false)}>
            {t("官方实时价目", "Live prices")}
          </button>
          <button aria-pressed={routes} onClick={() => show(true)}>
            {t("线路与自备 Key", "Routes & keys")}
          </button>
        </div>
      )}
      {d.pro && routes ? <Providers d={d} /> : <Prices d={d} />}
    </>
  );
}
export default function OneBridgeWindow() {
  const d = useDesktop();
  const { t, page, pro, prefs } = d;
  const main = useRef<HTMLElement>(null);
  useCommands(d);
  useEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [page, pro]);
  function nav(
    id: Page,
    Icon: typeof Terminal,
    title: string,
    badge?: ReactNode,
  ) {
    return (
      <button
        className="v-nav"
        aria-current={page === id ? "page" : undefined}
        aria-label={title}
        title={title}
        onClick={() => d.navigate(id)}
      >
        <Icon size={17} />
        <span>{title}</span>
        {badge}
      </button>
    );
  }
  return (
    <div className="ob-v3 v-shell">
      <header className="v-top" data-tauri-drag-region>
        <div className="v-logo" data-tauri-drag-region>
          <img src="./window/brand.svg" width="22" height="22" alt="" />
          <strong>OneBridge</strong>
        </div>
        <button
          className="ob-search"
          aria-label={t("快捷指令", "Commands")}
          onClick={() => d.open({ kind: "palette" })}
        >
          <Search size={15} />
          <span>{t("搜索快捷指令", "Search commands")}</span>
          {prefs.shortcut !== "off" && <kbd>{keyText[prefs.shortcut]}</kbd>}
        </button>
        <div
          className="v-segments v-mode"
          role="group"
          aria-label={t("显示模式", "Mode")}
        >
          <button aria-pressed={!pro} onClick={() => d.setPro(false)}>
            {t("简洁版", "Simple")}
          </button>
          <button aria-pressed={pro} onClick={() => d.setPro(true)}>
            {t("专业版", "Pro")}
          </button>
        </div>
      </header>
      <div className="v-body">
        <aside>
          <nav aria-label={t("主导航", "Navigation")}>
            {nav(
              "tools",
              Terminal,
              t("我的工具", "My tools"),
              <b className={"v-pill " + (d.count ? "positive" : "")}>
                {d.count}/3
              </b>,
            )}
            {nav(
              "models",
              Layers,
              t("模型与价目", "Models & prices"),
              <b className="v-pill">{d.catalog?.items.length ?? "—"}</b>,
            )}
            {nav(
              "extensions",
              Blocks,
              t("扩展与技能", "Extensions"),
              <small>MCP · Skills</small>,
            )}
            {nav("billing", Wallet, t("用量与账单", "Usage & billing"))}
          </nav>
          <Profile d={d} />
        </aside>
        <main ref={main} aria-label={t("主工作区", "Workspace")}>
          <div className="v-content">
            {d.error && (
              <div role="alert" className="v-warning">
                {d.error}
                <button className="v-link" onClick={() => void d.refresh()}>
                  {t("重试", "Retry")}
                </button>
              </div>
            )}
            {page === "tools" && <Tools d={d} />}
            {page === "models" && <Models d={d} />}
            {page === "extensions" && <Extensions d={d} />}
            {page === "billing" && <Billing d={d} />}
          </div>
        </main>
      </div>
      <Dialogs d={d} />
      {d.message && !d.modal && (
        <div className="v-toast" role="status">
          {d.message}
        </div>
      )}
    </div>
  );
}
