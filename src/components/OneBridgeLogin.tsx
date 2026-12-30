import { useCallback, useEffect, useState } from "react";
import { friendlyError } from "./OneBridgeExperience";
import { Github, Globe } from "lucide-react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type Methods = {
  email_code: boolean;
  password: boolean;
  oauth_providers: string[];
  invitation_required_for_registration?: boolean;
  // The three above say what this window can do by itself. A site that asks
  // for a human verification, which only its own pages can show, turns them
  // off and leaves the browser.
  browser_login?: boolean;
};
type Challenge = { challenge: boolean };
type Sent = {
  challenge_id: string;
  resend_after_seconds: number;
  expires_in: number;
};
const request = <T,>(action: string, fields: object = {}) =>
  invoke<T>("onebridge_action", { request: { action, ...fields } });
// The gateway's refusal of a native form while the site asks for a human
// verification.
const verificationRequired = "browser_verification_required";
const field = "block w-full rounded border bg-background px-3 py-2";
const button =
  "rounded-md border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50";

export function OneBridgeLogin({
  requiresSecondFactor,
  onLogin,
}: {
  requiresSecondFactor: boolean;
  onLogin: () => void;
}) {
  const { t } = useTranslation();
  const [methods, setMethods] = useState<Methods>();
  const [tab, setTab] = useState<"code" | "password">("code");
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [code, setCode] = useState("");
  const [second, setSecond] = useState(requiresSecondFactor),
    [totp, setTotp] = useState("");
  const [invitation, setInvitation] = useState(""),
    [sent, setSent] = useState<Sent>();
  const [resendAt, setResendAt] = useState(0),
    [clock, setClock] = useState(Date.now);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [browser, setBrowser] = useState(false);
  const [retry, setRetry] = useState(0);
  const countdown = Math.max(0, Math.ceil((resendAt - clock) / 1000));
  // No form of this window can sign in, and the browser can.
  const browserOnly =
    !!methods?.browser_login && !methods.email_code && !methods.password;
  const providers = ["github", "google"].filter(
    (provider) => !browserOnly || methods?.oauth_providers.includes(provider),
  );

  useEffect(() => {
    let active = true;
    request<Methods>("auth_methods")
      .then((m) => {
        if (!active) return;
        setMethods(m);
        if (!m.email_code) setTab("password");
      })
      .catch((e) => {
        if (active) setError(friendlyError(e));
      });
    return () => {
      active = false;
    };
  }, [retry]);
  useEffect(() => {
    if (!resendAt) return;
    const update = () => {
      const now = Date.now();
      setClock(now);
      if (now >= resendAt) setResendAt(0);
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [resendAt]);
  const complete = useCallback(
    (reply: Challenge) => {
      setBrowser(false);
      setPassword("");
      setCode("");
      setTotp("");
      setSecond(reply.challenge);
      if (!reply.challenge) onLogin();
    },
    [onLogin],
  );
  useEffect(() => {
    let active = true;
    let off: (() => void) | undefined;
    async function readResult() {
      try {
        const r = await request<Challenge | null>("auth_result");
        if (active && r) complete(r);
      } catch (e) {
        if (active) {
          setBrowser(false);
          setError(friendlyError(e));
        }
      }
    }
    void listen("onebridge-auth-changed", () => void readResult())
      .then((unlisten) => {
        if (!active) {
          unlisten();
          return;
        }
        off = unlisten;
        void readResult();
      })
      .catch(() => {
        if (active) void readResult();
      });
    return () => {
      active = false;
      off?.();
    };
  }, [complete]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(friendlyError(e));
      // The site began asking for a human verification after this window
      // read what it offers. Read it again, so that the browser is offered.
      if (String(e instanceof Error ? e.message : e) === verificationRequired)
        setRetry((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }
  function openBrowser(provider: string, invite: string | null) {
    void run(async () => {
      await request("oauth_start", { provider, invitation: invite });
      setBrowser(true);
    });
  }
  async function send() {
    const data = await request<Sent>("email_send", { email });
    setSent(data);
    setCode("");
    setClock(Date.now());
    setResendAt(Date.now() + data.resend_after_seconds * 1000);
  }
  function changeEmail(value: string) {
    setEmail(value);
    setSent(undefined);
    setCode("");
    setResendAt(0);
  }
  async function submit() {
    if (second) {
      await request("verify", { code: totp });
      setTotp("");
      onLogin();
      return;
    }
    if (tab === "password") {
      complete(await request<Challenge>("login", { email, password }));
      return;
    }
    if (!sent) {
      await send();
      return;
    }
    complete(
      await request<Challenge>("email_login", {
        email,
        code,
        challenge_id: sent.challenge_id,
        invitation: invitation || null,
      }),
    );
  }
  return (
    <section
      className="ob-login max-w-lg space-y-3 rounded-lg border p-5"
      aria-label={t("onebridge.login")}
    >
      {error && <p role="alert">{error}</p>}
      {!methods && error && (
        <button
          className={button}
          onClick={() => {
            setError("");
            setRetry((n) => n + 1);
          }}
        >
          {t("onebridge.refresh")}
        </button>
      )}
      {!second && browserOnly && <p>{t("onebridge.browserOnly")}</p>}
      {!second && !browserOnly && (
        <div role="tablist" aria-label={t("onebridge.login")}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "code"}
            disabled={busy || methods?.email_code === false}
            className={button}
            onClick={() => setTab("code")}
          >
            {t("onebridge.emailLogin")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "password"}
            disabled={busy || methods?.password === false}
            className={button}
            onClick={() => setTab("password")}
          >
            {t("onebridge.passwordLogin")}
          </button>
        </div>
      )}
      <form
        className="space-y-3"
        hidden={!second && browserOnly}
        onSubmit={(e) => {
          e.preventDefault();
          void run(submit);
        }}
      >
        {second ? (
          <label className="block">
            {t("onebridge.otp")}
            <input
              required
              className={field}
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              value={totp}
              onChange={(e) => setTotp(e.target.value)}
            />
          </label>
        ) : (
          <>
            <label className="block">
              {t("onebridge.email")}
              <input
                type="email"
                required
                className={field}
                placeholder="name@example.com"
                autoComplete="username"
                value={email}
                onChange={(e) => changeEmail(e.target.value)}
              />
            </label>
            {tab === "password" ? (
              <label className="block">
                {t("onebridge.password")}
                <input
                  required
                  className={field}
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            ) : (
              sent && (
                <label className="block">
                  {t("onebridge.emailCode")}
                  <input
                    required
                    className={field}
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
              )
            )}
            {methods?.invitation_required_for_registration && (
              <label className="block">
                {t("onebridge.invitation")}
                <input
                  className={field}
                  value={invitation}
                  maxLength={128}
                  onChange={(e) => setInvitation(e.target.value)}
                />
              </label>
            )}
          </>
        )}
        <button
          className={button}
          disabled={
            busy ||
            (!second &&
              (tab === "code"
                ? !methods?.email_code
                : methods?.password === false))
          }
        >
          {second
            ? t("onebridge.verify")
            : tab === "code" && !sent
              ? t("onebridge.sendCode")
              : t("onebridge.login")}
        </button>
        {!second && tab === "code" && sent && (
          <button
            type="button"
            className={button}
            disabled={busy || countdown > 0}
            onClick={() => void run(send)}
          >
            {t("onebridge.resend")}
            {countdown > 0 ? ` (${countdown}s)` : ""}
          </button>
        )}
      </form>
      {!second && (
        <div className="ob-oauth flex gap-2">
          {methods?.browser_login && (
            <button
              type="button"
              className={`${button} ob-browser`}
              disabled={busy}
              onClick={() => openBrowser("browser", null)}
            >
              <Globe aria-hidden="true" size={16} />
              {t("onebridge.browserLogin")}
            </button>
          )}
          {providers.map((provider) => (
            <button
              key={provider}
              type="button"
              className={button}
              disabled={busy || !methods?.oauth_providers.includes(provider)}
              onClick={() => openBrowser(provider, invitation || null)}
            >
              {provider === "github" ? (
                <Github aria-hidden="true" size={16} />
              ) : (
                <span className="ob-google" aria-hidden="true">
                  G
                </span>
              )}
              {t("onebridge.providerLogin", {
                provider: provider === "github" ? "GitHub" : "Google",
              })}
            </button>
          ))}
        </div>
      )}
      {browser && <p role="status">{t("onebridge.browserPending")}</p>}
    </section>
  );
}
