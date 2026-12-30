import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";

import { usePreferences } from "./onebridge/Preferences";
import { translate } from "./onebridge/locale";
import i18n from "@/i18n";
import { settingsApi } from "@/lib/api/settings";
import { refreshModels, usePublicCatalog } from "@/lib/onebridgeCatalog";
import { subscribeWindowFocus } from "@/lib/windowActivity";

export const supportUrl = "https://onebridge.site/pricing?chat=1";
export const tools = ["claude_code", "codex_cli", "workbuddy"] as const;
export type Tool = (typeof tools)[number];
export const names = {
  claude_code: "Claude Code",
  codex_cli: "Codex (CLI / Desktop)",
  workbuddy: "WorkBuddy",
};
export const compact = { ...names, codex_cli: "Codex" };
export const appId = {
  claude_code: "claude",
  codex_cli: "codex",
  workbuddy: "workbuddy",
} as const;
const paths = {
  claude_code: "~/.claude/settings.json",
  codex_cli: "~/.codex/config.toml",
  workbuddy: "~/.workbuddy/models.json",
};
type Device = {
  binding_id: string;
  installation_id: string;
  tool: Tool;
  status: string;
  label?: string;
  last_used_at?: string;
};
type Local = {
  configured: boolean;
  signed_in: boolean;
  requires_2fa?: boolean;
  origin?: string;
  device_name?: string;
  email?: string;
  keychain?: boolean;
} & Partial<
  Record<Tool, { managed: boolean; installed: boolean; config_path?: string }>
>;
export type Snapshot = {
  id: string;
  tool: Tool;
  created: string;
  reason: string;
  route: string;
  model?: string;
};
type Workspace = Partial<
  Record<
    Tool,
    {
      short_path?: string;
      binding?: string;
      masked?: string;
      conflict?: boolean;
      model?: string;
      route?: string;
    }
  >
> & {
  installation?: string;
  providers?: Array<{
    id: string;
    tool: Tool;
    name: string;
    url: string;
    model: string;
  }>;
  snapshots?: Snapshot[];
};
type Profile = {
  contract_version: string;
  routes: Array<{ tool: Tool; model: string }>;
  topup_products?: Array<{
    product_id: string;
    amount_cny_fen: string;
    methods: string[];
  }>;
  capabilities?: string[];
};
type Summary = {
  available_units: string;
  today_spent_units?: string;
  cache_savings_units?: string;
  recent_usage?: Array<{
    request_id: string;
    tool: Tool;
    model: string;
    occurred_at: string;
    state: string;
    charged_units?: string;
    input_tokens?: number;
    output_tokens?: number;
    cache_read_tokens?: number;
    cache_creation_tokens?: number;
  }>;
};
type Session = { profile?: Profile; summary?: Summary; devices?: Device[] };
export type Page = "tools" | "models" | "billing" | "extensions";
export type SettingsTab = "account" | "snapshots" | "desktop";
export type Overlay =
  | { kind: "login"; connect?: Tool[] }
  | { kind: "config"; tool: Tool }
  | { kind: "recharge" | "help" | "palette" | "doctor" | "widget" }
  | { kind: "settings"; tab?: SettingsTab }
  | { kind: "provider"; tool: Tool }
  | { kind: "mcp" | "prompt" }
  | {
      kind: "confirm";
      title: string;
      body: string;
      label: string;
      accept: () => Promise<void>;
    };

export const call = <T,>(action: string, fields: object = {}) =>
  invoke<T>("onebridge_action", { request: { action, ...fields } });
export function formatUnits(
  raw?: string | null,
  display: "exact" | "balance" | "micro" | "precision" = "exact",
) {
  if (raw == null || !/^\d+$/.test(raw)) return "—";
  const units = BigInt(raw);
  const digits =
    display === "precision"
      ? 6
      : display === "exact"
        ? 8
        : display === "micro" && units < 1000000n
          ? 4
          : 2;
  const divisor = 10n ** BigInt(8 - digits);
  const rounded = (units + divisor / 2n) / divisor;
  if (display === "micro" && units > 0n && rounded === 0n) return "< ¥0.0001";
  const str = rounded.toString().padStart(digits + 1, "0");
  return (
    "¥" +
    str.slice(0, -digits) +
    "." +
    (display === "precision"
      ? str.slice(-digits)
      : str.slice(-digits).replace(/0+$/, "").padEnd(2, "0"))
  );
}
export function price(p: string) {
  return (
    "¥" +
    Number(p).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 8,
      useGrouping: false,
    })
  );
}
export function useCopy() {
  const { i18n } = useTranslation();
  return (zh: string, english: string) => translate(i18n.language, zh, english);
}
// Codes the native layer and the gateway use for conflicts a user can resolve.
// Each is a fixed identifier, so it is safe to explain.
const reasons = new Map<string, [string, string]>([
  [
    "browser_verification_required",
    [
      "登录需要先完成人机验证，请在浏览器中登录",
      "Signing in needs a human verification first. Sign in with your browser.",
    ],
  ],
  [
    "config_modified",
    [
      "本机配置在接通后被修改过，请先断开此工具",
      "The local configuration changed after connecting. Disconnect this tool first.",
    ],
  ],
  [
    "device_key_present",
    [
      "配置里仍有 OneBridge 设备密钥，请先移除，或在「设置」的配置快照中恢复",
      "This file still holds a OneBridge device key. Remove it, or restore a snapshot under Settings.",
    ],
  ],
  [
    "claude_api_key_helper",
    [
      "Claude 配置启用了 apiKeyHelper，请先移除再接通",
      "Claude settings use apiKeyHelper. Remove it before connecting.",
    ],
  ],
  [
    "codex_active_profile",
    [
      "Codex 配置指定了 profile，请先移除再接通",
      "Codex config selects a profile. Remove it before connecting.",
    ],
  ],
  [
    "codex_provider_exists",
    [
      "Codex 配置里已有名为 onebridge 的 Provider，请先改名或移除",
      "Codex config already has a provider named onebridge. Rename or remove it first.",
    ],
  ],
  [
    "workbuddy_model_exists",
    [
      "WorkBuddy 里已有同名的自定义模型，请先移除或换一个模型",
      "WorkBuddy already has a custom model with this ID. Remove it or choose another model.",
    ],
  ],
  ...["binding_exists", "binding_changed", "idempotency_conflict"].map(
    (reason): [string, [string, string]] => [
      reason,
      [
        "此工具的设备绑定刚刚发生变化，请稍后重试",
        "This tool’s device binding just changed. Try again shortly.",
      ],
    ],
  ),
]);
export function friendlyError(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  const known = reasons.get(msg);
  if (known) return translate(i18n.language, known[0], known[1]);
  // Native errors may contain paths, server diagnostics or sensitive material.
  if (
    /^(?:请|配置|本机|当前|系统|暂|未找到|快照|设备|连接|模型|此|无法|输入|验证码|登录|该|所选)[\u3400-\u9fff，。！、 ]{1,64}$/u.test(
      msg,
    )
  )
    return msg;
  return "操作未完成，请检查网络或本机配置后重试";
}
export function useDesktop() {
  const t = useCopy();
  const [page, setPage] = useState<Page>("tools");
  const [routes, showRoutes] = useState(false);
  const [edge, setEdge] = useState<boolean>();
  const [environmentIssues, setEnvironmentIssues] = useState(false);
  function navigate(next: Page) {
    showRoutes(false);
    setPage(next);
  }
  const [modal, setModal] = useState<Overlay | null>(null);
  const [messages, setMessages] = useState<
    { id: number; text: string; expires: number }[]
  >([]);
  const nextId = useRef(0);
  const open = useCallback((next: Overlay | null) => {
    // Dialog feedback and workspace notifications must not leak into each other.
    setMessages([]);
    setModal(next);
  }, []);
  function notify(text: string) {
    const item = { id: ++nextId.current, text, expires: Date.now() + 4200 };
    setMessages((items) => [...items.slice(-2), item]);
  }
  const deadline = messages[0]?.expires;
  useEffect(() => {
    if (deadline === undefined) return;
    const timer = setTimeout(
      () => {
        const now = Date.now();
        setMessages((items) => items.filter((item) => item.expires > now));
      },
      Math.max(0, deadline - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [deadline]);
  const [local, setLocal] = useState<Local>();
  const prefs = usePreferences(local?.signed_in ? local.email : undefined);
  const [workspace, setWorkspace] = useState<Workspace>({});
  const [installed, setInstalled] = useState<Partial<Record<Tool, boolean>>>(
    {},
  );
  const [session, setSession] = useState<Session>({});
  const [picks, pick] = useState<Partial<Record<Tool, string>>>({});
  const [latency, setLatency] = useState<Partial<Record<Tool, number>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const account = useRef<string>();
  const lock = useRef(false),
    generation = useRef(0);
  const catalog = usePublicCatalog(setEdge);
  const signed = !!local?.signed_in;
  const models = (tool: Tool) =>
    (catalog?.items ?? []).filter((m) => m.tools.includes(tool));
  const selected = (tool: Tool) => {
    const list = models(tool);
    const id = picks[tool] ?? workspace[tool]?.model;
    return list.find((m) => m.model_id === id) ?? list[0];
  };
  const path = (tool: Tool) =>
    workspace[tool]?.short_path ?? local?.[tool]?.config_path ?? paths[tool];
  const managed = (tool: Tool) => !!local?.[tool]?.managed;
  const devices = (session.devices ?? []).filter((b) => b.status === "active");
  const binding = (tool: Tool) =>
    devices.find(
      (b) =>
        b.tool === tool &&
        (workspace[tool]?.binding
          ? b.binding_id === workspace[tool]?.binding
          : !!workspace.installation &&
            b.installation_id === workspace.installation),
    );
  const connected = (tool: Tool) =>
    managed(tool) &&
    !workspace[tool]?.conflict &&
    (!signed || !session.devices || !!binding(tool));
  const count = tools.filter(connected).length;
  const refresh = useCallback(async () => {
    const seq = ++generation.current;
    const valid = () => seq === generation.current;
    try {
      const next = await call<Local>("local");
      if (!valid()) return;
      setLocal(next);
      if (!next.signed_in || next.email !== account.current) setSession({});
      account.current = next.email;
      const [ws, remote] = await Promise.allSettled([
        call<Workspace>("workspace"),
        next.signed_in
          ? Promise.all([
              call<Profile>("profile"),
              call<Summary>("summary"),
              call<{ items: Device[] }>("bindings"),
            ])
          : Promise.resolve(undefined),
      ]);
      if (!valid()) return;
      if (ws.status === "fulfilled") setWorkspace(ws.value ?? {});
      if (next.signed_in) setEdge(remote.status === "fulfilled");
      if (remote.status === "fulfilled" && remote.value) {
        const [profile, summary, bindings] = remote.value;
        setSession({ profile, summary, devices: bindings.items ?? [] });
      }
      const failed = [ws, remote].find((v) => v.status === "rejected");
      setError(
        failed?.status === "rejected" ? friendlyError(failed.reason) : "",
      );
    } catch (e) {
      if (valid()) setError(friendlyError(e));
    }
  }, []);
  const scan = useCallback(async () => {
    const result = await call<Partial<Record<Tool, boolean>>>("environment");
    setInstalled(result ?? {});
  }, []);
  useEffect(() => {
    void refresh();
    void scan().catch(() => setInstalled({}));
    const off = subscribeWindowFocus(() => {
      if (!lock.current) void refresh();
    });

    return () => {
      generation.current++;
      off();
    };
  }, [refresh, scan]);
  async function run(fn: () => Promise<void>, success?: string) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    if (modal) setMessages([]);
    try {
      await fn();
      if (success) notify(success);
      return true;
    } catch (e) {
      notify(friendlyError(e));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const copy = (text: string) =>
    run(
      () => navigator.clipboard.writeText(text),
      t("已复制到剪贴板", "Copied"),
    );
  const web = (url = "https://api.onebridge.site/dashboard") =>
    run(() => settingsApi.openExternal(url).then(() => {}));
  function confirm(
    title: string,
    body: string,
    label: string,
    accept: () => Promise<void>,
  ) {
    open({ kind: "confirm", title, body, label, accept });
  }
  async function write(
    tool: Tool,
    model?: string,
    rotate = false,
    active = managed(tool),
  ) {
    const id = model ?? selected(tool)?.model_id;
    if (!id || !models(tool).some((m) => m.model_id === id))
      throw Error("此模型已不可用，请重新选择");
    const expected = binding(tool)?.binding_id;
    if (active && !expected) throw Error("当前账号未绑定此工具，请核对账号");
    if (active && !rotate)
      await call("update_model", { tool, model: id, expected });
    else
      await call("takeover", {
        tool,
        model: id,
        expected: rotate ? expected : null,
      });
    pick((prev) => ({ ...prev, [tool]: id }));
    setLatency((prev) => ({ ...prev, [tool]: undefined }));
  }
  async function connect(list: Tool[], afterLogin = false) {
    if (!signed && !afterLogin) {
      open({ kind: "login", connect: list });
      return;
    }
    const targets = list.every(connected)
      ? list
      : list.filter((tool) => !connected(tool));
    await run(async () => {
      const profile = await call<Profile>("profile");
      const failures: string[] = [];
      for (const tool of targets) {
        const model = selected(tool)?.model_id;
        try {
          if (
            !model ||
            !profile.routes.some((r) => r.tool === tool && r.model === model)
          )
            throw Error("所选模型暂不可用");
          await write(tool, model);
        } catch (e) {
          failures.push(compact[tool] + " · " + friendlyError(e));
        }
      }
      await refresh();
      if (failures.length) {
        void refreshModels();
        notify(failures.join(" · "));
      } else
        notify(
          t(
            "已写入配置，请重新打开对应工具",
            "Saved. Restart the selected tools.",
          ),
        );
    });
  }
  async function detach(tool: Tool, keep = false) {
    const r = await call<{ restored: boolean; revoked: boolean }>("restore", {
      tool,
      keep_modified: keep,
    });
    if (!r.revoked)
      throw Error(
        r.restored
          ? "配置已恢复，设备尚未撤销，请联网后重试"
          : "设备尚未撤销，请联网后重试",
      );
    setLatency((prev) => ({ ...prev, [tool]: undefined }));
    if (!r.restored)
      notify(
        t(
          "设备密钥已撤销，本机文件保持原样",
          "Device key revoked. The local file was left as it is.",
        ),
      );
  }
  function disconnect(tool: Tool) {
    // A file changed since takeover cannot be put back, and the key must
    // still be revocable from this machine.
    if (workspace[tool]?.conflict)
      return confirm(
        t("断开接管", "Disconnect") + " · " + compact[tool],
        t(
          "本机配置在接通后被修改过，无法自动恢复。继续将保留当前文件，只撤销此工具的设备密钥。文件里的 OneBridge 配置随之失效，重新接通前需要移除，或在「设置」的配置快照中恢复。",
          "The local configuration changed after connecting and cannot be restored automatically. Continuing keeps the current file and only revokes this tool’s device key. The OneBridge settings left in the file stop working. Remove them before reconnecting, or restore a snapshot under Settings.",
        ),
        t("保留文件并撤销", "Keep file and revoke"),
        () => detach(tool, true),
      );
    confirm(
      t("断开接管", "Disconnect") + " · " + compact[tool],
      t(
        "将恢复接通前的本机配置，并撤销此工具的设备密钥。",
        "Restore the previous local configuration and revoke this tool’s device key.",
      ),
      t("确认断开", "Disconnect"),
      () => detach(tool),
    );
  }
  function choose(tool: Tool, model: string) {
    if (!managed(tool)) {
      pick((v) => ({ ...v, [tool]: model }));
      return;
    }
    if (!signed) {
      open({ kind: "login" });
      return;
    }
    void run(
      async () => {
        try {
          await write(tool, model);
        } finally {
          await refresh();
        }
      },
      t("默认模型已更新", "Default model updated"),
    );
  }
  function ping(tool?: Tool) {
    if (!signed && tool) {
      open({ kind: "login" });
      return;
    }
    void run(async () => {
      const bound = tool && connected(tool);
      if (tool) setLatency((prev) => ({ ...prev, [tool]: undefined }));
      const start = performance.now();
      let ok = false;
      try {
        if (!signed) {
          // Anonymous connectivity uses the same conditional public catalog read.
          ok = await refreshModels();
        } else {
          const r = await call<{
            edge_reachable: boolean;
            upstream_contacted: boolean;
            device_check?: { state: string };
          }>("ping", { tool: bound ? tool : null });
          ok = r.upstream_contacted === false && r.edge_reachable === true;
          if (ok && bound && r.device_check?.state !== "active")
            throw Error("设备连接异常，请重新接通");
        }
      } finally {
        setEdge(ok);
      }
      if (!ok) throw Error("连接未通过，请检查网络");
      const ms = Math.max(1, Math.round(performance.now() - start));
      if (tool) setLatency((prev) => ({ ...prev, [tool]: ms }));
      const label = tool
        ? compact[tool] +
          (bound
            ? t(" · 设备连接正常", " · Device reachable")
            : t(
                " · 网关可达，工具尚未接通",
                " · Gateway reachable, tool disconnected",
              ))
        : t("直连正常", "Connected");
      notify(label + " · " + ms + " ms");
    });
  }
  function requireLogin() {
    if (signed) return true;
    open({ kind: "login" });
    return false;
  }
  async function login() {
    const pending = modal?.kind === "login" ? modal.connect : undefined;
    open(null);
    localStorage.removeItem("onebridge.pendingOrder");
    setSession({});
    await refresh();
    if (pending) await connect(pending, true);
  }
  async function logout() {
    await call("logout");
    generation.current++;
    setSession({});
    pick({});
    setLatency({});
    open(null);
    localStorage.removeItem("onebridge.pendingOrder");
    await refresh();
  }
  return {
    page,
    prefs,
    navigate,
    routes,
    showRoutes,
    edge,
    environmentIssues,
    setEnvironmentIssues,
    modal,
    open,
    messages,
    notify,
    message: messages.at(-1)?.text,
    error,
    busy,
    run,
    confirm,
    local,
    workspace,
    signed,
    installed,
    latency,
    session,
    devices,
    binding,
    catalog,
    managed,
    connected,
    count,
    models,
    selected,
    choose,
    path,
    ping,
    write,
    detach,
    connect,
    disconnect,
    scan,
    refresh,
    login,
    logout,
    requireLogin,
    copy,
    web,
    t,
  };
}
export type Desktop = ReturnType<typeof useDesktop>;
