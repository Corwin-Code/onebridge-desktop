import i18n from "@/i18n";
import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { QRCodeSVG } from "qrcode.react";
import App from "../App";
import { settingsApi } from "../lib/api/settings";

type Tool = "claude_code" | "codex_cli";
interface Local {
  configured: boolean;
  signed_in: boolean;
  origin?: string;
  claude_code: { installed: boolean; managed: boolean };
  codex_cli: { installed: boolean; managed: boolean };
}
interface Profile {
  capabilities: string[];
  routes: {
    tool: Tool;
    model: string;
    tariff_version: string;
    trial_available: boolean;
    retail_token_bands?: {
      input_units_per_million: string;
      output_units_per_million: string;
    }[];
  }[];
  topup_products: {
    product_id: string;
    amount_cny_fen: string;
    methods: string[];
  }[];
}
interface Summary {
  available_units: string;
  held_units: string;
  today_spent_units?: string;
  cache_savings_units?: string;
  recent_usage: {
    request_id: string;
    model: string;
    state: string;
    charged_units?: string;
    input_tokens?: number;
    output_tokens?: number;
    cache_read_tokens?: number;
    cache_creation_tokens?: number;
    ttft_ms?: number;
  }[];
}
interface Binding {
  binding_id: string;
  tool: Tool;
  status: string;
  label?: string;
  installation_id: string;
}
interface Order {
  order_id: string;
  state: string;
}
interface Checkout {
  operation: string;
  product: string;
  method: string;
  id?: string;
}
const modeKey = "onebridge.experienceMode",
  orderKey = "onebridge.pendingOrder";
const labels: Record<Tool, string> = {
  claude_code: "Claude Code",
  codex_cli: "Codex CLI",
};
const orderStates = (): Record<string, string> => ({
  waiting_confirmation: i18n.t("onebridge.waiting"),
  paid_pending_credit: i18n.t("onebridge.pendingCredit"),
  credited: i18n.t("onebridge.credited"),
  expired: i18n.t("onebridge.expired"),
  cancelled: i18n.t("onebridge.cancelled"),
  partially_refunded: i18n.t("onebridge.partRefund"),
  refunded: i18n.t("onebridge.refunded"),
  review: i18n.t("onebridge.review"),
  refund_pending: i18n.t("onebridge.pendingRefund"),
});
const request = <T,>(action: string, fields: object = {}) =>
  invoke<T>("onebridge_action", { request: { action, ...fields } });
export function formatUnits(s?: string | null) {
  if (s == null || !/^\d+$/.test(s)) return i18n.t("onebridge.unknown");
  const n = BigInt(s);
  return (
    "¥" +
    n / 100000000n +
    "." +
    (n % 100000000n)
      .toString()
      .padStart(8, "0")
      .replace(/0+$/, "")
      .padEnd(2, "0")
  );
}
function pendingOrder(): Checkout | null {
  try {
    return JSON.parse(localStorage.getItem(orderKey) ?? "null");
  } catch {
    return null;
  }
}

export default function OneBridgeExperience() {
  useTranslation();
  const [pro, setPro] = useState(
    () => localStorage.getItem(modeKey) === "professional",
  );
  const [seenPro, setSeenPro] = useState(pro);
  function change(value: boolean) {
    setPro(value);
    if (value) setSeenPro(true);
    localStorage.setItem(modeKey, value ? "professional" : "simple");
  }
  return (
    <>
      {seenPro && (
        <div className={pro ? "h-full" : "hidden"}>
          <App />
        </div>
      )}
      {pro ? (
        <button
          className="fixed bottom-4 right-5 z-50 rounded-lg border bg-background px-4 py-2 text-sm"
          onClick={() => change(false)}
        >
          {i18n.t("onebridge.simple")}
        </button>
      ) : (
        <Simple onPro={() => change(true)} />
      )}
    </>
  );
}
function Simple({ onPro }: { onPro: () => void }) {
  const [local, setLocal] = useState<Local>(),
    [profile, setProfile] = useState<Profile>(),
    [summary, setSummary] = useState<Summary>(),
    [bindings, setBindings] = useState<Binding[]>([]);
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [otp, setOtp] = useState(""),
    [challenge, setChallenge] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [refresh, setRefresh] = useState(0);
  const [models, setModels] = useState<Partial<Record<Tool, string>>>({});
  const [checkout, setCheckout] = useState<Checkout | null>(pendingOrder),
    [qr, setQr] = useState(""),
    [order, setOrder] = useState<Order>();
  const [rotate, setRotate] = useState<Partial<Record<Tool, string>>>({});
  const run = useCallback(async (fn: () => Promise<void>) => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }, []);
  const reload = () => setRefresh((n) => n + 1);
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const info = await request<Local>("local");
        if (!current) return;
        setLocal(info);
        if (!info.signed_in) {
          setProfile(undefined);
          setSummary(undefined);
          setBindings([]);
          return;
        }
        const p = await request<Profile>("profile");
        const s = await request<Summary>("summary");
        const b = await request<{ items: Binding[] }>("bindings");
        if (current) {
          setProfile(p);
          setSummary(s);
          setBindings(b.items);
        }
      } catch (e) {
        if (current) setError(String(e));
      }
    })();
    return () => {
      current = false;
    };
  }, [refresh]);
  function save(v: Checkout | null) {
    setCheckout(v);
    if (v) localStorage.setItem(orderKey, JSON.stringify(v));
    else localStorage.removeItem(orderKey);
  }
  const orderFinished = (state?: string) =>
    !!state &&
    [
      "credited",
      "refunded",
      "partially_refunded",
      "cancelled",
      "expired",
    ].includes(state);
  useEffect(() => {
    if (!local?.signed_in || !checkout?.id) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const id = checkout.id;
    const tick = async () => {
      let delay = 1000;
      try {
        const status = await request<Order>("order_status", { id });
        if (!active) return;
        setOrder(status);
        if (orderFinished(status.state)) {
          setQr("");
          reload();
          return;
        }
      } catch (e) {
        if (!active) return;
        setError(String(e));
        delay = 5000;
      }
      if (active) timer = setTimeout(tick, delay);
    };
    void tick();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [checkout?.id, local?.signed_in]);
  async function place(product: string, method: string) {
    const op =
      checkout && checkout.product === product && checkout.method === method
        ? checkout
        : { product, method, operation: crypto.randomUUID() };
    save(op);
    const created = await request<{ qr_payload: string; order: Order }>(
      "order",
      op.id ? { product, method, operation: op.operation } : op,
    );
    setQr(created.qr_payload);
    setOrder(created.order);
    save({ ...op, id: created.order.order_id });
  }
  const btn =
    "rounded-md border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50";
  return (
    <main className="h-screen overflow-auto bg-background text-foreground">
      <div data-tauri-drag-region className="h-8" />
      <div className="mx-auto max-w-4xl space-y-7 px-8 pb-10">
        <header className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">OneBridge</h1>
          <nav className="flex gap-3">
            <button
              className={btn}
              onClick={() =>
                void settingsApi.openExternal(
                  "https://github.com/Corwin-Code/onebridge-server/issues",
                )
              }
            >
              {i18n.t("onebridge.help")}
            </button>
            <button className={btn} onClick={onPro}>
              {i18n.t("onebridge.pro")}
            </button>
          </nav>
        </header>
        {error && (
          <p role="alert" className="rounded border px-3 py-2">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {local && !local.configured && <p>{i18n.t("onebridge.noGateway")}</p>}
        {local?.configured && !local.signed_in && (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                if (challenge) {
                  await request("verify", { code: otp });
                  setOtp("");
                  setChallenge(false);
                } else {
                  const r = await request<{ challenge: boolean }>("login", {
                    email,
                    password,
                  });
                  setPassword("");
                  setChallenge(r.challenge);
                  if (r.challenge) return;
                }
                reload();
              });
            }}
          >
            {challenge ? (
              <label>
                {i18n.t("onebridge.otp")}
                <input
                  className="block rounded border p-2"
                  autoComplete="one-time-code"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  required
                />
              </label>
            ) : (
              <>
                <label>
                  {i18n.t("onebridge.email")}
                  <input
                    className="block rounded border p-2"
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                <label>
                  {i18n.t("onebridge.password")}
                  <input
                    className="block rounded border p-2"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
              </>
            )}
            <button className={btn} disabled={busy}>
              {challenge
                ? i18n.t("onebridge.verify")
                : i18n.t("onebridge.login")}
            </button>
            {local.origin && (
              <button
                type="button"
                className={btn}
                onClick={() =>
                  void settingsApi.openExternal(local.origin + "/register")
                }
              >
                {i18n.t("onebridge.register")}
              </button>
            )}
          </form>
        )}
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{i18n.t("onebridge.tools")}</h2>
          {(Object.keys(labels) as Tool[]).map((tool) => {
            const routes = profile?.routes.filter((r) => r.tool === tool) ?? [];
            const model = models[tool] ?? routes[0]?.model;
            const installed = local?.[tool];
            return (
              <article
                key={tool}
                className="flex flex-wrap items-center gap-3 rounded-lg border p-4"
              >
                <div className="mr-auto">
                  <strong>{labels[tool]}</strong>
                  <p className="text-sm">
                    {installed?.managed
                      ? i18n.t("onebridge.managed")
                      : installed?.installed
                        ? i18n.t("onebridge.detected")
                        : i18n.t("onebridge.notDetected")}
                  </p>
                </div>
                {routes.length > 0 && (
                  <select
                    aria-label={
                      labels[tool] + " " + i18n.t("onebridge.model") + ""
                    }
                    value={model}
                    onChange={(e) =>
                      setModels({ ...models, [tool]: e.target.value })
                    }
                  >
                    {routes.map((r) => (
                      <option key={r.tariff_version}>{r.model}</option>
                    ))}
                  </select>
                )}
                {installed?.managed ? (
                  <button
                    className={btn}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const r = await request<{ revoked: boolean }>(
                          "restore",
                          { tool },
                        );
                        setNotice(
                          r.revoked
                            ? i18n.t("onebridge.restored")
                            : i18n.t("onebridge.revokePending"),
                        );
                        reload();
                      })
                    }
                  >
                    {i18n.t("onebridge.restore")}
                  </button>
                ) : (
                  <button
                    className={btn}
                    disabled={busy || !model}
                    onClick={() =>
                      void run(async () => {
                        await request("takeover", {
                          tool,
                          model,
                          expected: rotate[tool] ?? null,
                        });
                        setNotice(i18n.t("onebridge.installed"));
                        reload();
                      })
                    }
                  >
                    {i18n.t("onebridge.takeover")}
                  </button>
                )}
                {local?.signed_in && (
                  <button
                    className={btn}
                    onClick={() =>
                      void run(async () => {
                        const p = await request<{
                          request_id: string;
                          device_check?: { state: string };
                        }>("ping", { tool: installed?.managed ? tool : null });
                        setNotice(
                          "" +
                            i18n.t("onebridge.reachable") +
                            " " +
                            (p.device_check?.state ??
                              i18n.t("onebridge.authenticated")) +
                            " · " +
                            p.request_id,
                        );
                      })
                    }
                  >
                    {i18n.t("onebridge.diagnostics")}
                  </button>
                )}
              </article>
            );
          })}
        </section>
        {summary && (
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">
              {i18n.t("onebridge.wallet")}
            </h2>
            <dl className="grid grid-cols-4 gap-4">
              {[
                [i18n.t("onebridge.available"), summary.available_units],
                [i18n.t("onebridge.held"), summary.held_units],
                [i18n.t("onebridge.spent"), summary.today_spent_units],
                [i18n.t("onebridge.savings"), summary.cache_savings_units],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-sm">{label}</dt>
                  <dd className="font-mono">{formatUnits(value)}</dd>
                </div>
              ))}
            </dl>
            {profile?.capabilities.includes("trial") && (
              <button
                className={btn}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await request("trial");
                    reload();
                    setNotice(i18n.t("onebridge.trialPosted"));
                  })
                }
              >
                {i18n.t("onebridge.trial")}
              </button>
            )}
            {profile?.topup_products.map((p) => (
              <div key={p.product_id} className="flex gap-2">
                {p.methods.map((method) => (
                  <button
                    className={btn}
                    key={method}
                    disabled={busy || !!checkout}
                    onClick={() => void run(() => place(p.product_id, method))}
                  >
                    {method === "wechat_native"
                      ? i18n.t("onebridge.wechat")
                      : i18n.t("onebridge.alipay")}
                    {i18n.t("onebridge.topup")}{" "}
                    {formatUnits(
                      (BigInt(p.amount_cny_fen) * 1000000n).toString(),
                    )}
                  </button>
                ))}
              </div>
            ))}
            {checkout && (
              <div className="space-y-2">
                {qr && <QRCodeSVG value={qr} size={180} marginSize={4} />}
                <p>
                  {order
                    ? (orderStates()[order.state] ?? order.state)
                    : i18n.t("onebridge.orderPending")}{" "}
                  {checkout.id}
                </p>
                {!qr && (!order || order.state === "waiting_confirmation") && (
                  <button
                    className={btn}
                    onClick={() =>
                      void run(() => place(checkout.product, checkout.method))
                    }
                  >
                    {i18n.t("onebridge.showQr")}
                  </button>
                )}
                {(qr || orderFinished(order?.state)) && (
                  <button
                    className={btn}
                    onClick={() => {
                      setQr("");
                      if (orderFinished(order?.state)) {
                        save(null);
                        setOrder(undefined);
                      }
                    }}
                  >
                    {i18n.t("onebridge.close")}
                  </button>
                )}
              </div>
            )}
          </section>
        )}
        {profile && (
          <details>
            <summary>{i18n.t("onebridge.prices")}</summary>
            {profile.routes.map((r) => (
              <div key={r.tariff_version}>
                {r.model} · {r.tariff_version}
                {r.retail_token_bands?.map((b, i) => (
                  <p key={i}>
                    {i18n.t("onebridge.millionInput")}{" "}
                    {formatUnits(b.input_units_per_million)}
                    {i18n.t("onebridge.priceOutput")}{" "}
                    {formatUnits(b.output_units_per_million)}
                  </p>
                ))}
              </div>
            ))}
          </details>
        )}
        {summary && (
          <section>
            <h2 className="text-lg font-semibold">
              {i18n.t("onebridge.history")}
            </h2>
            {!summary.recent_usage.length && (
              <p>{i18n.t("onebridge.noRequests")}</p>
            )}
            {summary.recent_usage.map((u) => (
              <article className="border-b py-2" key={u.request_id}>
                {u.model} · {u.state} · {formatUnits(u.charged_units)}
                <p className="text-sm">
                  {i18n.t("onebridge.input")}{" "}
                  {u.input_tokens ?? i18n.t("onebridge.unknown")}{" "}
                  {i18n.t("onebridge.output")}{" "}
                  {u.output_tokens ?? i18n.t("onebridge.unknown")}{" "}
                  {i18n.t("onebridge.cache")}{" "}
                  {u.cache_read_tokens ?? i18n.t("onebridge.unknown")} /{" "}
                  {u.cache_creation_tokens ?? i18n.t("onebridge.unknown")}{" "}
                  {i18n.t("onebridge.ttft")}{" "}
                  {u.ttft_ms == null
                    ? i18n.t("onebridge.unknown")
                    : u.ttft_ms + " ms"}
                </p>
                <small>{u.request_id}</small>
              </article>
            ))}
          </section>
        )}
        {bindings.length > 0 && (
          <details>
            <summary>{i18n.t("onebridge.bindings")}</summary>
            {bindings.map((b) => (
              <p key={b.binding_id}>
                {b.label || labels[b.tool]} · {b.status}{" "}
                {b.status === "active" && (
                  <>
                    <button
                      className={btn}
                      onClick={() =>
                        setRotate({ ...rotate, [b.tool]: b.binding_id })
                      }
                    >
                      {rotate[b.tool] === b.binding_id
                        ? i18n.t("onebridge.selected")
                        : i18n.t("onebridge.rotate")}
                    </button>
                    <button
                      className={btn}
                      onClick={() =>
                        void run(async () => {
                          await request("revoke", { id: b.binding_id });
                          reload();
                        })
                      }
                    >
                      {i18n.t("onebridge.revoke")}
                    </button>
                  </>
                )}
              </p>
            ))}
          </details>
        )}
        {local?.signed_in && (
          <div className="flex gap-2">
            <button className={btn} onClick={reload}>
              {i18n.t("onebridge.refresh")}
            </button>
            <button
              className={btn}
              onClick={() =>
                void run(async () => {
                  await request("logout");
                  setQr("");
                  setOrder(undefined);
                  save(null);
                  reload();
                })
              }
            >
              {i18n.t("onebridge.logout")}
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
