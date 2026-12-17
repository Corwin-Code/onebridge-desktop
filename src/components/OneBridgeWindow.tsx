import {
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Blocks,
  Check,
  Languages,
  MessageCircle,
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
  supportUrl,
  type Page,
  type Desktop,
} from "./OneBridgeExperience";
import { Tools, ToolActions } from "./onebridge/Tools";
import { Billing } from "./onebridge/Billing";
import { Models, Extensions } from "./onebridge/Professional";
import { Dialogs } from "./onebridge/Dialogs";
import { isMac, keyText, languages } from "./onebridge/Preferences";
import { useCommands } from "./onebridge/Commands";
import { GatewayAndInbox } from "./onebridge/Notifications";
import { Avatar } from "./onebridge/Avatar";
import "./OneBridgeWindow.css";
import "./onebridge/Workspace.css";

function LanguagePicker({ d }: { d: Desktop }) {
  const { t, prefs } = d;
  const [open, show] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const label = t("语言", "Language");
  useLayoutEffect(() => {
    if (!open || !d.signed) return;
    function position() {
      if (!menu.current || !root.current) return;
      const { right, top } = root.current.getBoundingClientRect();
      const flyout = menu.current;
      flyout.style.left =
        Math.min(right + 12, window.innerWidth - flyout.offsetWidth - 8) + "px";
      flyout.style.top =
        Math.max(
          8,
          Math.min(top - 6, window.innerHeight - flyout.offsetHeight - 8),
        ) + "px";
    }
    position();
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [open, d.signed]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) show(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      className="ob-language"
      ref={root}
      onMouseEnter={() => show(true)}
      onMouseLeave={() => {
        if (!root.current?.contains(document.activeElement)) show(false);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) show(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowDown") {
          if (e.target !== trigger.current) return;
          e.preventDefault();
          show(true);
          requestAnimationFrame(() =>
            root.current
              ?.querySelector<HTMLButtonElement>("[aria-pressed=true]")
              ?.focus(),
          );
        } else if (open && (e.key === "Escape" || e.key === "ArrowLeft")) {
          e.stopPropagation();
          e.preventDefault();
          show(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        title={label}
        aria-label={label}
        aria-expanded={open}
        className={d.signed ? "" : "v-btn plain"}
        onClick={(e) => {
          e.stopPropagation();
          show(true);
        }}
      >
        <Languages />
        {d.signed && (
          <>
            {label}
            <ChevronRight />
          </>
        )}
      </button>
      {open && (
        <div
          ref={menu}
          className="ob-languages"
          role="group"
          aria-label={label}
        >
          {(Object.keys(languages) as (keyof typeof languages)[]).map(
            (code) => (
              <button
                key={code}
                lang={code}
                disabled={d.busy}
                aria-pressed={prefs.language === code}
                onClick={() => {
                  show(false);
                  void d.run(() => prefs.setLanguage(code));
                }}
              >
                {languages[code]}
                {prefs.language === code && <Check size={14} />}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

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
  const low =
    balance != null &&
    /^\d+$/.test(balance) &&
    BigInt(balance) < 1_000_000_000n;
  const settings = t("设置", "Settings");
  if (!signed)
    return (
      <div className="ob-profile ob-guest">
        <button className="v-btn" onClick={() => d.open({ kind: "login" })}>
          <User />
          {t("登录", "Sign in")}
        </button>
        <LanguagePicker d={d} />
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
      <div className="ob-user-card">
        <button
          className="ob-user"
          aria-label={t("我的账户", "My account")}
          aria-expanded={show}
          ref={trigger}
          onClick={() => toggle(!show)}
        >
          <Avatar prefs={prefs} />
          <span className="ob-name">
            <b title={prefs.name}>{prefs.name}</b>
            <span title={precise} data-tip={precise}>
              {formatUnits(balance, "balance")}
            </span>
          </span>
        </button>
        <button
          type="button"
          className="ob-topup"
          data-low={low}
          onClick={(e) => {
            e.stopPropagation();
            toggle(false);
            d.open({ kind: "recharge" });
          }}
        >
          {t("充值", "Top up")}
        </button>
      </div>
      {show && (
        <div className="ob-pop" onClick={() => toggle(false)}>
          <small title={d.local?.email}>{d.local?.email}</small>
          <hr />
          <button onClick={() => d.open({ kind: "settings" })}>
            <Settings2 />
            {settings}
            <kbd>{isMac ? "⌘," : "Ctrl+,"}</kbd>
          </button>
          <LanguagePicker d={d} />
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

function WorkspaceHeader({ d }: { d: Desktop }) {
  const { t, page } = d;
  const [title, subtitle] = {
    tools: [
      t("我的工具", "My tools"),
      d.signed
        ? t(
            "修改默认模型后自动同步，退出桌面端后已接通的工具仍可直连。",
            "Model changes sync automatically. Connected tools keep working when you quit.",
          )
        : t(
            "请先登录 OneBridge 账号，即可安全写入本机专属设备密钥并直连全部终端工具。",
            "Sign in to securely configure your local tools.",
          ),
    ],
    models: [
      t("模型与价目", "Models & prices"),
      t(
        "透明按量计费，支持官方直连与自备 Key 灵活切换。",
        "Pay for what you use. Switch between direct access and your own key.",
      ),
    ],
    extensions: [
      t("扩展与技能", "Extensions"),
      t(
        "按需勾选，将本机配置同步到所选工具。",
        "Choose which tools receive each local configuration.",
      ),
    ],
    billing: [
      t("用量与账单", "Usage & billing"),
      t(
        "查看可用余额、消费趋势和每笔用量明细。",
        "Review your balance, spending trends and usage details.",
      ),
    ],
  }[page];
  return (
    <header className="ob-page-head">
      <div>
        <div className="v-row">
          <h1>{title}</h1>
          {page === "tools" && (
            <span className={"v-pill " + (d.count === 3 ? "positive" : "")}>
              {t("已接通", "Connected")} {d.count} / 3
            </span>
          )}
        </div>
        <p>{subtitle}</p>
      </div>
      {page === "tools" && <ToolActions d={d} />}
    </header>
  );
}
export default function OneBridgeWindow() {
  const d = useDesktop();
  const { t, page, routes, prefs } = d;
  const main = useRef<HTMLElement>(null);
  useCommands(d);
  useEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [page, routes]);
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
        <GatewayAndInbox key={d.signed ? d.local?.email : "guest"} d={d} />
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
        <div className="ob-workspace">
          <main ref={main} aria-label={t("主工作区", "Workspace")}>
            <div className="v-content">
              <WorkspaceHeader d={d} />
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
          <div className="ob-floating">
            {!d.modal && d.messages.length > 0 && (
              <div className="ob-toasts" role="log" aria-live="polite">
                {d.messages.map(({ id, text }) => (
                  <div className="v-toast" key={id}>
                    {text}
                  </div>
                ))}
              </div>
            )}
            <button
              className="ob-consult"
              onClick={() => void d.web(supportUrl)}
            >
              <MessageCircle size={15} />
              {t("在线咨询", "Contact support")}
            </button>
          </div>
        </div>
      </div>
      <Dialogs d={d} />
    </div>
  );
}
