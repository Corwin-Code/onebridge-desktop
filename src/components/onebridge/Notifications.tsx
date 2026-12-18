import { account, useAccountRefresh } from "./Account";
import { downloadsUrl } from "@/lib/updater";
import { useCallback, useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowUpRight,
  Bell,
  BellOff,
  Megaphone,
  Download,
  Cloud,
  CheckCheck,
  Layers,
  Stethoscope,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { tools, type Desktop } from "../OneBridgeExperience";

type Kind = "balance" | "models" | "doctor";
type Notice = {
  kind: Kind | "remote";
  item?: InboxItem;
  revision: number;
  title: string;
  body: string;
  icon: LucideIcon;
  action: string;
  run?: () => void;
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

type InboxItem = {
  id: string;
  title: string;
  content: string;
  read: boolean;
  category: "announcement" | "model" | "balance" | "update";
};

function validItem(item: InboxItem) {
  return (
    item &&
    typeof item.id === "string" &&
    typeof item.title === "string" &&
    typeof item.content === "string" &&
    typeof item.read === "boolean" &&
    ["announcement", "balance", "model", "update"].includes(item.category)
  );
}

function useInbox(email: string, revision?: number, amount?: string | null) {
  const [items, replace] = useState<InboxItem[]>();
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const saving = useRef(false);
  const refresh = useCallback(
    async (passive = false) => {
      if (!email || saving.current) return;
      const current = ++seq.current;
      try {
        const result = await account<{ items: InboxItem[] }>(email, {
          kind: "notifications",
          passive,
        });
        if (current !== seq.current) return;
        if (!Array.isArray(result?.items) || !result.items.every(validItem))
          throw Error("invalid_inbox");
        replace(result.items);
        setOffline(false);
      } catch {
        if (current === seq.current) setOffline(true);
      }
    },
    [email],
  );
  useAccountRefresh(email, refresh);
  // Session summary and model revision settle independently after sign-in.
  const previous = useRef({ revision, amount });
  useEffect(() => {
    const old = previous.current;
    previous.current = { revision, amount };
    if (
      (old.revision != null && old.revision !== revision) ||
      (old.amount != null && old.amount !== amount)
    )
      void refresh(true);
  }, [revision, amount, refresh]);
  useEffect(
    () => () => {
      seq.current++;
    },
    [],
  );

  async function acknowledge(state: "read" | "cleared", id?: string) {
    if (!email || saving.current) return false;
    const current = ++seq.current;
    saving.current = true;
    setBusy(true);
    try {
      await account(
        email,
        id
          ? { kind: "read", id }
          : { kind: state === "read" ? "read_all" : "clear" },
      );
      if (current !== seq.current) return false;
      replace((old) =>
        state === "cleared"
          ? []
          : old?.map((n) => (!id || id === n.id ? { ...n, read: true } : n)),
      );
      return true;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return { items, offline, refresh, busy, acknowledge };
}

export function GatewayAndInbox({ d }: { d: Desktop }) {
  const { t, catalog, signed, session, modal } = d;
  const [open, toggle] = useState(false);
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
  const inbox = useInbox(
    signed ? (d.local?.email ?? "") : "",
    catalog?.catalog_version,
    amount,
  );
  // An empty authenticated inbox is authoritative, including after a clear.
  const fallback = !signed || (inbox.offline && !inbox.items);
  const low =
    signed &&
    amount != null &&
    /^\d+$/.test(amount) &&
    BigInt(amount) < 1_000_000_000n;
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

  const notices: Notice[] = [];
  for (const item of inbox.items ?? []) {
    const common = {
      kind: "remote" as const,
      item,
      revision: 0,
      title: item.title,
      body: item.content,
    };
    switch (item.category) {
      case "balance":
        notices.push({
          ...common,
          icon: Wallet,
          title: t("余额偏低", "Low balance"),
          body: t(
            "可用余额已低于 ¥10，请及时充值。",
            "Your balance is below ¥10. Top up to keep using your tools.",
          ),
          action: t("扫码充值", "Top up"),
          run: () => d.open({ kind: "recharge" }),
        });
        break;
      case "model":
        notices.push({
          ...common,
          icon: Layers,
          title: t("新模型上线", "New model available"),
          action: t("查看价目", "See prices"),
          run: () => d.navigate("models"),
        });
        break;
      case "update":
        notices.push({
          ...common,
          icon: Download,
          title: t("桌面端有新版本", "Desktop update available"),
          action: t("前往官网下载", "Download from OneBridge"),
          run: () => void d.web(downloadsUrl),
        });
        break;
      case "announcement":
        notices.push({
          ...common,
          icon: Megaphone,
          action: item.read ? "" : t("标记已读", "Mark read"),
        });
    }
  }
  if (fallback && low)
    notices.push({
      kind: "balance",
      revision: 1,
      icon: Wallet,
      title: t("余额偏低", "Low balance"),
      body: t(
        "可用余额已低于 ¥10，请及时充值。",
        "Your balance is below ¥10. Top up to keep using your tools.",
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
  if (fallback && catalog?.items.length)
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
  const status = (n: Notice) =>
    n.kind === "remote"
      ? n.item?.read
        ? "read"
        : undefined
      : flags[n.kind]?.revision === n.revision
        ? flags[n.kind]?.state
        : undefined;
  const visible = notices.filter((n) => status(n) !== "cleared");
  const unread = visible.some((n) => !status(n));
  async function change(
    rows: Notice[],
    state: "cleared" | "read",
    single = false,
  ) {
    if (rows.some((n) => n.item && (state === "cleared" || !n.item.read))) {
      try {
        if (
          !(await inbox.acknowledge(
            state,
            single ? rows[0].item?.id : undefined,
          ))
        )
          return;
      } catch {
        d.notify(
          t(
            "通知未同步，请重试",
            "Notifications could not be synced. Try again.",
          ),
        );
        return;
      }
    }
    mark((old) => {
      const next = { ...old };
      for (const n of rows)
        if (n.kind !== "remote") next[n.kind] = { revision: n.revision, state };
      return next;
    });
    if (single && rows[0].run) {
      toggle(false);
      rows[0].run();
    }
  }
  return (
    <div className="ob-actions">
      <Popover.Root
        open={open}
        onOpenChange={(next) => {
          toggle(next);
          if (next) void inbox.refresh();
        }}
      >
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
                disabled={!unread || inbox.busy}
                onClick={() => change(visible, "read")}
              >
                <CheckCheck size={14} />
                {t("全部已读", "Mark all read")}
              </button>
              <button
                className="v-link"
                disabled={!visible.length || inbox.busy}
                onClick={() => change(visible, "cleared")}
              >
                {t("清空", "Clear")}
              </button>
            </div>
            <div className="ob-inbox-list">
              {visible.map((n) => (
                <div
                  key={n.item?.id ?? n.kind}
                  className="ob-notice"
                  data-read={!!status(n)}
                >
                  <n.icon size={17} aria-hidden="true" />
                  <div>
                    <strong>{n.title}</strong>
                    <p>{n.body}</p>
                    {n.action && (
                      <button
                        className="v-link"
                        disabled={inbox.busy}
                        onClick={() => void change([n], "read", true)}
                      >
                        {n.action}
                        {n.run && <ArrowUpRight size={13} />}
                      </button>
                    )}
                  </div>
                  {!status(n) && <i />}
                </div>
              ))}
              {inbox.offline && (
                <p role="status" className="ob-quiet">
                  {t("通知暂未同步", "Notifications temporarily offline")}
                </p>
              )}
              {!visible.length && (fallback || inbox.items) && (
                <p className="ob-quiet">
                  <BellOff size={20} />
                  {t("暂无通知", "No notifications")}
                </p>
              )}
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
