import { useEffect, useState } from "react";
import { Gift, Copy, LogIn, QrCode, Receipt, RefreshCw } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { refreshModels } from "@/lib/onebridgeCatalog";
import {
  call,
  compact,
  formatUnits,
  price,
  tools,
  type Desktop,
} from "../OneBridgeExperience";

function Activity({ d }: { d: Desktop }) {
  const { signed, session, t } = d;
  const recent = session.summary?.recent_usage?.slice(0, 5) ?? [];
  return (
    <section className="v-card v-box">
      {signed && (
        <div className="v-between">
          <strong>{t("近期调用明细", "Recent usage")}</strong>
          <button className="v-link" onClick={() => void d.web()}>
            {t("全部账单 ↗", "All bills ↗")}
          </button>
        </div>
      )}
      {!recent.length ? (
        <div className="v-empty">
          <Receipt size={18} />
          <b>{t("暂无本地消费记录", "No usage yet")}</b>
          <p>
            {signed
              ? t(
                  "使用接通的工具后，可在这里查看明细。",
                  "Your next requests will appear here.",
                )
              : t(
                  "登录后此处将展示最近 5 笔调用明细。",
                  "Sign in to see your five most recent requests.",
                )}
          </p>
        </div>
      ) : (
        <ul className="v-usage">
          {recent.map((u) => {
            const tokens =
              (u.input_tokens ?? 0) +
              (u.output_tokens ?? 0) +
              (u.cache_read_tokens ?? 0) +
              (u.cache_creation_tokens ?? 0);
            return (
              <li key={u.request_id} className="v-between">
                <div>
                  <b>{u.model}</b> <small>{compact[u.tool]}</small>
                  <p>
                    {u.occurred_at &&
                      new Date(u.occurred_at).toLocaleString(d.prefs.language, {
                        month: "2-digit",
                        day: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}{" "}
                    · {tokens.toLocaleString("en-US")} Tokens
                  </p>
                </div>
                <strong className="v-mono" title={formatUnits(u.charged_units)}>
                  {u.state === "settled"
                    ? formatUnits(u.charged_units, "micro")
                    : u.state === "released"
                      ? t("未扣费", "No charge")
                      : t("处理中", "Processing")}
                </strong>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function invoiceNote(t: Desktop["t"]) {
  return t(
    "单笔实付满 ¥200，可在网页控制台申请电子发票。",
    "Request an e-invoice in the web console for a single payment of ¥200 or more.",
  );
}

export function Billing({ d }: { d: Desktop }) {
  const {
    t,
    signed,
    session: { summary: s },
  } = d;
  const balance =
    t("精确余额", "Exact balance") +
    " " +
    formatUnits(s?.available_units, "precision");
  useEffect(() => {
    void d.refresh();
  }, [d.refresh]);
  return (
    <>
      <div className="v-grid">
        <section className="v-card v-box v-wallet">
          {signed ? (
            <>
              <div className="v-between">
                <div>
                  <span>
                    {t("可用余额（人民币）", "Available balance (CNY)")}
                  </span>
                  <div
                    className="v-amount"
                    tabIndex={0}
                    title={balance}
                    data-tip={balance}
                  >
                    {formatUnits(s?.available_units, "balance")}
                  </div>
                  <div className="v-spending">
                    <span title={formatUnits(s?.today_spent_units)}>
                      {t("今日消费", "Today")}{" "}
                      <strong>
                        {formatUnits(s?.today_spent_units, "micro")}
                      </strong>
                    </span>
                    <span
                      className="v-green"
                      title={formatUnits(s?.cache_savings_units)}
                    >
                      {t("缓存已省", "Cache savings")}{" "}
                      <strong>
                        {formatUnits(s?.cache_savings_units, "micro")}
                      </strong>
                    </span>
                  </div>
                </div>
                <button
                  className="v-btn teal"
                  onClick={() => d.open({ kind: "recharge" })}
                >
                  <QrCode />
                  {t("扫码充值", "Top up")}
                </button>
              </div>
              <div className="v-between v-payment-note">
                <span>{t("微信 / 支付宝直充", "WeChat Pay / Alipay")}</span>
                <span>{invoiceNote(t)}</span>
              </div>
            </>
          ) : (
            <div>
              <span>{t("账户可用余额", "Available balance")}</span>
              <h1>
                {t(
                  "登录后查看余额与账单",
                  "Sign in to see your balance and bills",
                )}
              </h1>
              <p>{invoiceNote(t)}</p>
              <button
                className="v-btn teal"
                onClick={() => d.open({ kind: "login" })}
              >
                <LogIn />
                {t("立即登录账号", "Sign in")}
              </button>
            </div>
          )}
        </section>
        <Trend d={d} />
      </div>
      <Activity d={d} />
      <Invite d={d} />
    </>
  );
}

type Day = { day: string; spent_units: string };
function Trend({ d }: { d: Desktop }) {
  const { t, signed } = d;
  const [daily, set] = useState<Day[]>();
  const [rev, retry] = useState(0);
  useEffect(() => {
    let live = true;
    set(undefined);
    if (signed)
      void call<{ daily: Day[] }>("activity")
        .then((r) => {
          if (live) set(r.daily ?? []);
        })
        .catch(() => {
          if (live) set([]);
        });
    return () => {
      live = false;
    };
  }, [d.local?.email, d.session.summary, signed, rev]);
  const peak = Math.max(
    1,
    ...(daily ?? []).map((row) => Number(row.spent_units)),
  );
  return (
    <section className="v-card v-box">
      <strong>{t("近 7 日消费趋势", "Last 7 days")}</strong>
      {!signed ? (
        <p className="v-empty">
          {t("登录后查看趋势", "Sign in to see your trend")}
        </p>
      ) : daily?.length ? (
        <div className="ob-chart">
          {daily.map(({ day, spent_units: raw }) => (
            <div
              key={day}
              data-tip={formatUnits(raw, "precision")}
              title={day + " · " + formatUnits(raw, "precision")}
              tabIndex={0}
            >
              <div>
                <i style={{ height: (Number(raw) / peak) * 100 + "%" }} />
              </div>
              <small>{day.slice(5).replace("-", "/")}</small>
            </div>
          ))}
        </div>
      ) : (
        <div className="v-empty">
          {daily ? (
            <button className="v-link" onClick={() => retry((v) => v + 1)}>
              {t("重试", "Retry")}
            </button>
          ) : (
            "—"
          )}
        </div>
      )}
    </section>
  );
}

function Invite({ d }: { d: Desktop }) {
  const { t } = d;
  const [url, setUrl] = useState("");
  const [rev, retry] = useState(0);
  const [failed, fail] = useState(false);
  useEffect(() => {
    let live = true;
    fail(false);
    setUrl("");
    if (d.signed)
      void call<{ aff_code: string }>("invitation")
        .then(({ aff_code }) => {
          if (!live) return;
          if (!aff_code) fail(true);
          else
            setUrl(
              "https://onebridge.site/?ref=" + encodeURIComponent(aff_code),
            );
        })
        .catch(() => {
          if (live) fail(true);
        });
    return () => {
      live = false;
    };
  }, [d.local?.email, d.signed, rev]);
  return (
    <section className="v-card v-between ob-invite">
      <strong>
        <Gift size={17} />
        {t("邀请好友享 10% 算力返佣", "Invite friends and earn 10% in credits")}
      </strong>
      <button
        className="v-btn"
        disabled={d.signed && !failed && !url}
        onClick={() => {
          if (d.requireLogin()) {
            if (failed) retry((v) => v + 1);
            else void d.copy(url);
          }
        }}
      >
        <Copy />
        {failed ? t("重试", "Retry") : t("复制邀请链接", "Copy invite link")}
      </button>
    </section>
  );
}

export function Prices({ d }: { d: Desktop }) {
  const { t, catalog } = d;
  const [filter, setFilter] = useState("");
  const all = catalog?.items ?? [];
  const families = [...new Set(all.map((m) => m.family))].filter(Boolean);
  const active = families.includes(filter) ? filter : "";
  return (
    <>
      <div className="v-between">
        <h1>{t("模型与价目", "Models & prices")}</h1>
      </div>
      <section className="v-card">
        <div className="v-between v-card-heading">
          <div>
            <h2>{t("官方实时价目表", "Live model prices")}</h2>
            <p>{t("单位：元 / 百万 Token", "CNY per million tokens")}</p>
          </div>
          <div className="v-row">
            <div
              role="group"
              aria-label={t("模型系列", "Model family")}
              className="v-segments"
            >
              {["", ...families].map((f) => (
                <button
                  key={f}
                  aria-pressed={f === active}
                  onClick={() => setFilter(f)}
                >
                  {f || t("全部", "All")} (
                  {all.filter((m) => !f || m.family === f).length})
                </button>
              ))}
            </div>
            <button
              className="v-btn"
              disabled={d.busy}
              onClick={() =>
                void d.run(async () => {
                  await refreshModels();
                })
              }
            >
              <RefreshCw />
              {t("刷新价目", "Refresh prices")}
            </button>
          </div>
        </div>
        {all.length ? (
          <table className="v-table">
            <thead>
              <tr>
                {[
                  t("模型名称", "Model"),
                  t("适用工具", "Tools"),
                  t("输入", "Input") + " (¥/1M)",
                  t("缓存读取", "Cached") + " (¥/1M)",
                  t("输出", "Output") + " (¥/1M)",
                ].map((col) => (
                  <th key={col}>{col}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {all
                .filter((m) => !active || m.family === active)
                .map((m) => (
                  <tr key={m.model_id}>
                    <td>
                      <b>{m.display_name}</b> <small>{m.family}</small>
                    </td>
                    <td>
                      {tools
                        .filter((tool) => m.tools.includes(tool))
                        .map((tool) => compact[tool])
                        .join(" · ")}
                    </td>
                    <td data-label={t("输入", "Input")}>
                      {price(m.input_price_cny)}
                    </td>
                    <td data-label={t("缓存读取", "Cache Read")}>
                      {price(m.cache_read_price_cny)}
                    </td>
                    <td data-label={t("输出", "Output")}>
                      {price(m.output_price_cny)}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : (
          <div className="v-empty">
            {catalog
              ? t("精选模型接入中", "Models coming soon")
              : t("价目暂时不可用", "Prices unavailable")}
            <button
              className="v-link"
              onClick={() =>
                void d.web("https://onebridge.site/pricing?chat=1")
              }
            >
              {t("在线咨询", "Contact support")}
            </button>
          </div>
        )}
      </section>
    </>
  );
}

type Order = { order_id: string; state: string };
type Checkout = {
  product: string;
  method: string;
  operation: string;
  id?: string;
};
const orderKey = "onebridge.pendingOrder";
function pending(): Checkout | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(orderKey) ?? "null");
    if (data?.operation && data.product && data.method) return data;
  } catch {
    /* Invalid cache is never submitted. */
  }
}
export function Recharge({ d }: { d: Desktop }) {
  const { t } = d;
  // Only an exact, enabled product returned by the account API can create an order.
  const offered = d.session.profile?.topup_products ?? [];
  const amounts = [25, 50, 100, 200, 500, 1000].map((yuan) => ({
    yuan,
    product: offered.find(
      (p) =>
        p.amount_cny_fen === String(yuan * 100) &&
        p.methods.some((m) => m === "wechat_native" || m === "alipay_qr"),
    ),
  }));
  const [checkout, setCheckout] = useState(pending);
  const [selection, select] = useState(checkout?.product);
  const product =
    selection ?? amounts.find((a) => a.product)?.product?.product_id;
  const active = amounts.find(
    (a) => a.product?.product_id === product,
  )?.product;
  const methods = [
    ["wechat_native", t("微信支付", "WeChat Pay")],
    ["alipay_qr", t("支付宝", "Alipay")],
  ];
  const [payment, choose] = useState(checkout?.method);
  const method =
    payment ?? methods.find(([id]) => active?.methods.includes(id))?.[0] ?? "";
  const [order, setOrder] = useState<Order>();
  const [qr, setQr] = useState("");
  const [pollError, setPollError] = useState(false);
  const status: Record<string, string> = {
    waiting_confirmation: t("等待支付", "Awaiting payment"),
    paid_pending_credit: t("支付成功，正在入账", "Payment received"),
    credited: t("已到账", "Credited"),
    cancelled: t("已取消", "Cancelled"),
    expired: t("订单已过期", "Expired"),
    refunded: t("已退款", "Refunded"),
    partially_refunded: t("已部分退款", "Partially refunded"),
    review: t("正在核对订单", "Review in progress"),
    refund_pending: t("退款处理中", "Refund in progress"),
  };
  const finished =
    !!order &&
    [
      "credited",
      "cancelled",
      "expired",
      "refunded",
      "partially_refunded",
    ].includes(order.state);
  const { refresh } = d;
  useEffect(() => {
    if (!checkout?.id) return;
    let stop = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const id = checkout.id;
    async function update() {
      let delay = 2500;
      try {
        const o = await call<Order>("order_status", { id });
        if (stop) return;
        setOrder(o);
        setPollError(false);
        if (o.state !== "waiting_confirmation") setQr("");
        if (
          [
            "credited",
            "cancelled",
            "expired",
            "refunded",
            "partially_refunded",
          ].includes(o.state)
        ) {
          localStorage.removeItem(orderKey);
          await refresh();
          return;
        }
      } catch {
        if (stop) return;
        setPollError(true);
        delay = 6000;
      }
      if (!stop) timer = setTimeout(update, delay);
    }
    void update();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [checkout?.id, refresh]);
  function save(v: Checkout) {
    setCheckout(v);
    localStorage.setItem(orderKey, JSON.stringify(v));
  }
  async function create() {
    if (!product || !active?.methods.includes(method)) return;
    const operation =
      checkout?.product === product && checkout?.method === method && !finished
        ? checkout.operation
        : crypto.randomUUID();
    const next = { product, method, operation };
    save(next);
    const r = await call<{ order: Order; qr_payload: string }>("order", next);
    save({ ...next, id: r.order.order_id });
    setOrder(r.order);
    setQr(r.order.state === "waiting_confirmation" ? r.qr_payload : "");
  }
  const locked = Boolean(checkout?.id && !finished);
  return (
    <div className="v-form">
      <div>
        <b>{t("选择充值金额", "Choose amount")}</b>
        <div className="v-amounts">
          {amounts.map(({ yuan, product: p }) => (
            <button
              className="v-btn"
              key={yuan}
              aria-pressed={!!p && product === p.product_id}
              disabled={!p || d.busy || locked}
              title={p ? undefined : t("该金额暂不可用", "Amount unavailable")}
              onClick={() => {
                if (!p) return;
                select(p.product_id);
                choose(p.methods.includes(method) ? method : undefined);
              }}
            >
              ¥{yuan}
            </button>
          ))}
        </div>
      </div>
      <div>
        <b>{t("支付方式", "Payment method")}</b>
        <div className="v-amounts methods">
          {methods.map(([v, label]) => (
            <button
              className="v-btn"
              key={v}
              aria-pressed={method === v}
              disabled={d.busy || locked || !active?.methods.includes(v)}
              onClick={() => choose(v)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {!!qr && (
        <div className="v-qr">
          <QRCodeSVG value={qr} size={146} marginSize={2} />
        </div>
      )}
      {order && (
        <strong role="status">
          {status[order.state] ?? t("订单处理中", "Processing")}
        </strong>
      )}
      {pollError && (
        <p>{t("暂时无法更新订单，正在重试", "Order unavailable. Retrying…")}</p>
      )}
      {!amounts.some((a) => a.product) && !locked && (
        <p>
          {t(
            "暂未开放在线充值，请稍后再试。",
            "Top-ups are temporarily unavailable.",
          )}
        </p>
      )}
      <p>{invoiceNote(t)}</p>
      {(!locked ||
        (!!active && !qr && order?.state === "waiting_confirmation")) && (
        <button
          className="v-btn teal"
          disabled={d.busy || !active?.methods.includes(method)}
          onClick={() => void d.run(create)}
        >
          {locked
            ? t("重新显示付款码", "Show QR code")
            : t("生成付款码", "Create payment QR")}
        </button>
      )}
    </div>
  );
}
