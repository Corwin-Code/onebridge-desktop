import { useEffect, useState } from "react";
import { LogIn, QrCode, Receipt, RefreshCw } from "lucide-react";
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
          <strong>{t("近期消费明细", "Recent usage")}</strong>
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
                      new Date(u.occurred_at).toLocaleString(
                        t("zh-CN", "en-US"),
                        {
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        },
                      )}{" "}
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

export function Billing({ d }: { d: Desktop }) {
  const {
    t,
    signed,
    catalog,
    session: { summary: s },
  } = d;
  const [filter, setFilter] = useState("");
  const all = catalog?.items ?? [];
  const families = [...new Set(all.map((m) => m.family))].filter(Boolean);
  const active = families.includes(filter) ? filter : "";
  const balance =
    t("精确余额", "Exact balance") + " " + formatUnits(s?.available_units);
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
                <span>{t("单笔满 ¥500 可开发票", "E-invoices from ¥500")}</span>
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
              <p>
                {t(
                  "按人民币计价，单笔实付满 ¥500 支持在线开具电子发票。",
                  "Prices in CNY. E-invoices available for a single payment of ¥500 or more.",
                )}
              </p>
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
        <Activity d={d} />
      </div>
      <section className="v-card">
        <div className="v-between v-card-heading">
          <div>
            <h2>{t("官方实时价目表", "Live model prices")}</h2>
            <p>
              {t("单位：元 / 百万 Token", "CNY per million tokens")}
              {catalog && (
                <>
                  {" "}
                  · {t("当前目录版本", "Catalog")}{" "}
                  <strong>v{catalog.catalog_version}</strong>
                </>
              )}
            </p>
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
              onClick={() => void d.run(refreshModels)}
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
  const products = d.session.profile?.topup_products ?? [];
  const [checkout, setCheckout] = useState(pending);
  const [product, select] = useState(
    checkout?.product ?? products[0]?.product_id,
  );
  const active = products.find((p) => p.product_id === product);
  const methods = [
    ["wechat_native", t("微信支付", "WeChat Pay")],
    ["alipay_qr", t("支付宝", "Alipay")],
  ];
  const [method, choose] = useState(
    checkout?.method ?? active?.methods[0] ?? "",
  );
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
    if (!active?.methods.includes(method)) return;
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
          {products.map((p) => (
            <button
              className="v-btn"
              key={p.product_id}
              aria-pressed={product === p.product_id}
              disabled={d.busy || locked}
              onClick={() => {
                select(p.product_id);
                choose(p.methods.includes(method) ? method : p.methods[0]);
              }}
            >
              ¥{Number(p.amount_cny_fen) / 100}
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
      {!active?.methods.length && (
        <p>
          {t(
            "暂未开放在线充值，请稍后再试。",
            "Top-ups are temporarily unavailable.",
          )}
        </p>
      )}
      <p>
        {t(
          "单笔实付满 ¥500，可在网页控制台申请电子发票。",
          "Request an e-invoice in the web console for a single payment of ¥500 or more.",
        )}
      </p>
      {(!locked || (!qr && order?.state === "waiting_confirmation")) && (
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
