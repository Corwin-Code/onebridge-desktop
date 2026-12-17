import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import {
  Blocks,
  ChevronRight,
  CircleHelp,
  ExternalLink,
  GitBranch,
  Globe,
  ShieldCheck,
  Terminal,
  User,
  Wallet,
} from "lucide-react";
import { syncLanguageFromSettings } from "@/i18n";
import { settingsApi } from "@/lib/api/settings";
import { formatUnits, useDesktop, type Page } from "./OneBridgeExperience";
import { Tools } from "./onebridge/Tools";
import { Billing } from "./onebridge/Billing";
import { Security } from "./onebridge/Security";
import { Providers, Extensions } from "./onebridge/Professional";
import { Dialogs } from "./onebridge/Dialogs";
import "./OneBridgeWindow.css";

export default function OneBridgeWindow() {
  const d = useDesktop();
  const { t, page, pro, signed, session } = d;
  const [version, setVersion] = useState("");
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    void getVersion()
      .then(setVersion)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [page]);
  const balance = session.summary?.available_units;
  const low = balance !== undefined && BigInt(balance) < 100000000n;
  const email = d.local?.email;
  const initials = (
    email
      ?.split("@")[0]
      .split(/[._-]/)
      .map((p) => p[0])
      .join("")
      .slice(0, 2) ?? ""
  ).toUpperCase();
  function nav(id: Page, Icon: typeof Terminal, title: string) {
    return (
      <button
        key={id}
        className="v-nav"
        aria-current={page === id ? "page" : undefined}
        aria-label={title}
        title={title}
        onClick={() => d.navigate(id)}
      >
        <Icon size={16} />
        <span>{title}</span>
        {id === "tools" && (
          <b className={"v-pill " + (d.count ? "positive" : "")}>{d.count}/3</b>
        )}
      </button>
    );
  }
  const caption =
    t("精确可用余额", "Available balance") + " " + formatUnits(balance);
  return (
    <div className="ob-v3 v-shell">
      <header className="v-top" data-tauri-drag-region>
        <div className="v-logo" data-tauri-drag-region>
          <img src="./window/brand.svg" width="24" height="24" alt="" />
          <strong>OneBridge</strong>
          {version && <span>v{version}</span>}
        </div>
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
        <div className="v-account">
          <button
            className="v-btn plain"
            title={t("帮助", "Help")}
            aria-label={t("帮助", "Help")}
            onClick={() => d.open({ kind: "help" })}
          >
            <CircleHelp />
            <span>{t("帮助", "Help")}</span>
          </button>
          <button
            className="v-btn plain"
            title={t("切换语言", "Language")}
            aria-label={t("切换语言", "Language")}
            onClick={() =>
              void d.run(async () => {
                const language = t("en", "zh") as "en" | "zh";
                const settings = await settingsApi.get();
                await settingsApi.save({ ...settings, language });
                await syncLanguageFromSettings(language);
              })
            }
          >
            <Globe />
            <span>{t("简体中文", "English")}</span>
          </button>
          {signed ? (
            <>
              <button
                className={"v-btn v-balance " + (low ? "low" : "")}
                title={caption}
                data-tip={caption}
                onClick={() => d.navigate("billing")}
              >
                <span>{t("余额", "Balance")}</span>
                <strong>{formatUnits(balance, "balance")}</strong>
                {low && <b>{t("偏低", "Low")}</b>}
              </button>
              <button
                className="v-avatar"
                title={email || t("我的账户", "My account")}
                aria-label={t("我的账户", "My account")}
                onClick={() => d.open({ kind: "account" })}
              >
                {initials || <User size={15} />}
              </button>
            </>
          ) : (
            <button
              className="v-btn dark"
              onClick={() => d.open({ kind: "login" })}
            >
              <User />
              {t("登录", "Sign in")}
            </button>
          )}
        </div>
      </header>
      <div className="v-body">
        <aside>
          <nav aria-label={t("主导航", "Navigation")}>
            <div className="v-section">{t("核心工作台", "Workspace")}</div>
            {nav("tools", Terminal, t("我的工具", "My tools"))}
            {nav("billing", Wallet, t("余额与价目", "Balance & prices"))}
            {nav(
              "security",
              ShieldCheck,
              t("设备与安全", "Devices & security"),
            )}
            {pro && (
              <>
                <div className="v-section pro">
                  {t("专业配置", "Advanced")}
                  <b>PRO</b>
                </div>
                {nav(
                  "providers",
                  GitBranch,
                  t("线路与自备 Key", "Routes & keys"),
                )}
                {nav("extensions", Blocks, t("MCP 与提示词", "MCP & prompts"))}
              </>
            )}
          </nav>
          <footer>
            <button
              className="v-btn plain"
              title={t("系统钥匙串", "System keychain")}
              onClick={() => d.navigate("security")}
            >
              <i
                className={
                  "v-dot " +
                  (signed && d.local?.keychain !== false ? "ready" : "")
                }
              />
              <span>
                {t("系统钥匙串", "Keychain")} ·{" "}
                {d.local?.keychain === false
                  ? t("不可用", "Unavailable")
                  : signed
                    ? t("已就绪", "Ready")
                    : t("未绑定", "Unbound")}
              </span>
              <ChevronRight />
            </button>
            <button
              className="v-btn"
              title={t("打开网页控制台", "Open web console")}
              onClick={() => void d.web()}
            >
              <ExternalLink />
              <span>{t("打开网页控制台", "Open web console")}</span>
            </button>
          </footer>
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
            {page === "billing" && <Billing d={d} />}
            {page === "security" && <Security d={d} />}
            {page === "providers" && <Providers d={d} />}
            {page === "extensions" && <Extensions d={d} />}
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
