import { useEffect, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowUpRight,
  Bell,
  BellOff,
  Cloud,
  CheckCheck,
  Layers,
  Stethoscope,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { settingsApi } from "@/lib/api/settings";
import { tools, type Desktop } from "../OneBridgeExperience";

type Kind = "balance" | "models" | "doctor" | "update";
type Notice = {
  kind: Kind;
  revision: number;
  title: string;
  body: string;
  icon: LucideIcon;
  action: string;
  run: () => void;
};
type Flags = Partial<
  Record<Kind, { revision: number; state: "read" | "cleared" }>
>;

// Store acknowledgement only. Never retain balances, paths, or model prices.
function readFlags(key: string): Flags {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

export function GatewayAndInbox({ d }: { d: Desktop }) {
  const { t, catalog, signed, session, modal } = d;
  const [open, toggle] = useState(false);
  const [manual, setManual] = useState(0);
  const key =
    (signed && d.local?.email
      ? "onebridge.user." + d.local.email.toLowerCase()
      : "onebridge.guest") + ".notices";
  const [flags, mark] = useState(() => readFlags(key));
  const edge = d.edge ?? (catalog === undefined ? undefined : !!catalog);
  const label =
    edge === undefined
      ? t(
          "正在连接云端网关 · 点击快速测速",
          "Connecting to the gateway · Click to test latency",
        )
      : edge
        ? t(
            "云端网关直连正常 · 点击快速测速",
            "Gateway connected · Click to test latency",
          )
        : t(
            "云端网关连接异常 · 点击重新测速",
            "Gateway disconnected · Click to retry",
          );
  const title = t("通知中心", "Notifications");
  const amount = session.summary?.available_units;
  const low =
    signed &&
    amount != null &&
    /^\d+$/.test(amount) &&
    BigInt(amount) < 100000000n;
  const conflict =
    d.environmentIssues || tools.some((tool) => d.workspace[tool]?.conflict);

  useEffect(() => {
    if (modal) toggle(false);
  }, [modal]);
  useEffect(() => {
    // Reset an acknowledged warning only after its underlying condition clears.
    mark((old) => {
      const resetBalance = old.balance && amount != null && !low;
      const resetDoctor = old.doctor && !conflict && !!d.workspace.installation;
      if (!resetBalance && !resetDoctor) return old;
      const next = { ...old };
      if (resetBalance) delete next.balance;
      if (resetDoctor) delete next.doctor;
      return next;
    });
  }, [amount, low, conflict, d.workspace.installation]);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(flags));
    } catch {
      /* session-only */
    }
  }, [key, flags]);

  function releases() {
    toggle(false);
    void d.run(async () => {
      await settingsApi.checkUpdates();
      setManual(Date.now());
    });
  }
  const notices: Notice[] = [];
  if (low)
    notices.push({
      kind: "balance",
      revision: 1,
      icon: Wallet,
      title: t("余额偏低", "Low balance"),
      body: t(
        "余额偏低，请及时充值以免影响使用。",
        "Top up to keep using your tools.",
      ),
      action: t("扫码充值", "Top up"),
      run: () => d.open({ kind: "recharge" }),
    });
  if (conflict)
    notices.push({
      kind: "doctor",
      revision: 1,
      icon: Stethoscope,
      title: t("检查工具环境", "Check your setup"),
      body: t(
        "本机配置可能影响工具连接。",
        "Local settings may affect your connection.",
      ),
      action: t("查看诊断", "Run diagnostics"),
      run: () => d.open({ kind: "doctor" }),
    });
  if (catalog?.items.length)
    notices.push({
      kind: "models",
      revision: catalog.catalog_version,
      icon: Layers,
      title: t("模型目录已同步", "Model catalog synced"),
      body: t(
        "已同步最新可用模型和价格。",
        "Available models and prices are up to date.",
      ),
      action: t("查看价目", "See prices"),
      run: () => d.navigate("models"),
    });
  if (manual)
    notices.unshift({
      kind: "update",
      revision: manual,
      icon: ArrowUpRight,
      title: t("已打开发布页", "Releases opened"),
      body: t(
        "可在发布页查看更新说明并手动下载。",
        "See release notes and download updates manually.",
      ),
      action: t("查看发布页", "View releases"),
      run: releases,
    });

  const status = (n: Notice) =>
    flags[n.kind]?.revision === n.revision ? flags[n.kind]?.state : undefined;
  const visible = notices.filter((n) => status(n) !== "cleared");
  const unread = visible.some((n) => !status(n));
  function change(rows: Notice[], state: "cleared" | "read") {
    mark((old) => {
      const next = { ...old };
      for (const n of rows) next[n.kind] = { revision: n.revision, state };
      return next;
    });
  }
  return (
    <div className="ob-actions">
      <Popover.Root open={open} onOpenChange={toggle}>
        <Popover.Trigger
          aria-label={title}
          title={title}
          className="ob-bell"
          data-unread={unread}
        >
          <Bell size={17} />
          {unread && <i aria-label={t("有未读通知", "Unread notifications")} />}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={10}
            collisionPadding={10}
            aria-label={title}
            className="ob-v3 ob-inbox"
          >
            <div className="ob-inbox-head">
              <h2>{title}</h2>
              <button
                className="v-link"
                disabled={!unread}
                onClick={() => change(visible, "read")}
              >
                <CheckCheck size={14} />
                {t("全部已读", "Mark all read")}
              </button>
              <button
                className="v-link"
                disabled={!visible.length}
                onClick={() => change(visible, "cleared")}
              >
                {t("清空", "Clear")}
              </button>
              <Popover.Close
                className="v-close"
                aria-label={t("关闭", "Close")}
              >
                <X size={15} />
              </Popover.Close>
            </div>
            <div className="ob-inbox-list">
              {visible.map((n) => (
                <div key={n.kind} className="ob-notice" data-read={!!status(n)}>
                  <n.icon size={17} aria-hidden="true" />
                  <div>
                    <strong>{n.title}</strong>
                    <p>{n.body}</p>
                    <button
                      className="v-link"
                      onClick={() => {
                        change([n], "read");
                        toggle(false);
                        n.run();
                      }}
                    >
                      {n.action}
                      <ArrowUpRight size={13} />
                    </button>
                  </div>
                  {!status(n) && <i />}
                </div>
              ))}
              {!visible.length && (
                <p className="ob-quiet">
                  <BellOff size={20} />
                  {t("暂无通知", "No notifications")}
                </p>
              )}
            </div>
            <div className="ob-inbox-foot">
              <button className="v-link" disabled={d.busy} onClick={releases}>
                {t("手动检查更新", "Check for updates")}
                <ArrowUpRight size={13} />
              </button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <button
        className="ob-gateway"
        disabled={d.busy}
        onClick={() => d.ping()}
        data-health={edge === undefined ? "unknown" : edge ? "ok" : "offline"}
        aria-label={label}
        title={label}
      >
        <Cloud size={17} />
        <i aria-hidden="true" />
      </button>
    </div>
  );
}
