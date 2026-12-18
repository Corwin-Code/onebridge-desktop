import { invoke } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

type Operation =
  | { kind: "profile" | "notifications"; passive: boolean }
  | { kind: "read_all" | "clear" }
  | { kind: "read"; id: string }
  | { kind: "nickname"; nickname: string }
  | { kind: "avatar"; avatar: string };

export function account<T>(email: string, operation: Operation) {
  return invoke<T>("onebridge_action", {
    request: { action: "account", email, operation },
  });
}

// Passive reads must not wake a hidden window. Focus also covers returning from
// the web console. No authentication, polling or mutations for a guest.
export function useAccountRefresh(
  email: string,
  refresh: (passive: boolean) => void,
) {
  useEffect(() => {
    if (!email) return;
    const sync = () => {
      if (!document.hidden) refresh(true);
    };
    if (!document.hidden) refresh(false);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    const timer = window.setInterval(sync, 10 * 60_000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [email, refresh]);
}

type Profile = { nickname: string; avatar: string };
export function safeAvatar(value: unknown) {
  return typeof value === "string" &&
    value.length <= 136560 &&
    /^data:image\/(?:png|webp|jpeg);base64,[a-zA-Z0-9+/]+={0,2}$/.test(value)
    ? value
    : "";
}
function cached(email: string) {
  const key = "onebridge.user." + email.toLowerCase();
  let nickname = "",
    avatar = "";
  if (email) {
    try {
      nickname = localStorage.getItem(key + ".nickname") ?? "";
      avatar = safeAvatar(localStorage.getItem(key + ".avatar"));
    } catch {
      /* The authenticated profile can still be used in memory. */
    }
  }
  return { key, nickname, avatar };
}

export function useAccountProfile(email: string) {
  const [user, update] = useState(() => cached(email));
  const session = useRef(0);
  const revision = useRef(0);
  const writes = useRef(new Set<keyof Profile>());
  useLayoutEffect(() => {
    update(cached(email));
    writes.current.clear();
    return () => {
      session.current++;
      revision.current++;
    };
  }, [email]);

  const apply = useCallback(
    (patch: Partial<Profile>) => {
      const key = "onebridge.user." + email.toLowerCase();
      update((prev) => (prev.key === key ? { ...prev, ...patch } : prev));
      for (const [field, value] of Object.entries(patch)) {
        try {
          if (value) localStorage.setItem(key + "." + field, value);
          else localStorage.removeItem(key + "." + field);
        } catch {
          /* Cache failure must not turn a successful PATCH into a retry. */
        }
      }
    },
    [email],
  );

  const refresh = useCallback(
    async (passive = false) => {
      if (!email || writes.current.size) return;
      const seq = ++revision.current;
      try {
        const data = await account<Profile>(email, {
          kind: "profile",
          passive,
        });
        if (seq === revision.current && typeof data?.nickname === "string") {
          apply({ nickname: data.nickname, avatar: safeAvatar(data.avatar) });
        }
      } catch {
        /* Keep this account's last confirmed profile while offline. */
      }
    },
    [apply, email],
  );
  useAccountRefresh(email, refresh);

  async function setUser(field: keyof Profile, value: string) {
    if (!email || writes.current.has(field)) throw Error("invalid_session");
    const slot = session.current;
    revision.current++;
    writes.current.add(field);
    try {
      await account(
        email,
        field === "avatar"
          ? { kind: field, avatar: value }
          : { kind: field, nickname: value },
      );
      if (slot === session.current) apply({ [field]: value });
    } finally {
      if (slot === session.current) writes.current.delete(field);
    }
  }

  return { user, setUser, refreshProfile: refresh };
}
