import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { useEffect, useLayoutEffect, useState } from "react";
import { settingsApi } from "@/lib/api/settings";
import { syncLanguageFromSettings } from "@/i18n";

export const shell = <T>(action: string, fields: object = {}) =>
  invoke<T>("onebridge_shell", { request: { action, ...fields } });
export const shortcuts = ["search", "palette", "space", "off"] as const;
export type Binding = (typeof shortcuts)[number];
export const isMac = /Mac/.test(navigator.platform);
export const keyText: Record<Binding, string> = {
  search: isMac ? "⌘ K" : "Ctrl K",
  palette: isMac ? "⌘ ⇧ P" : "Ctrl ⇧ P",
  space: isMac ? "⌥ Space" : "Alt Space",
  off: "",
};
export const colors = [
  "#273e3b",
  "#cb6549",
  "#25796d",
  "#67518a",
  "#3b6297",
  "#6a5943",
];
export const languages = {
  zh: "简体中文",
  "zh-TW": "繁體中文",
  en: "English",
  ja: "日本語",
};
const modes = ["system", "light", "dark"] as const;
export type Mode = (typeof modes)[number];
function pref<T extends string>(key: string, opts: readonly T[]) {
  const raw = localStorage.getItem(key);
  return opts.find((x) => x === raw) ?? opts[0];
}
export function useScheme(mode: string) {
  useLayoutEffect(() => {
    const q = window.matchMedia?.("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.obScheme =
        mode === "system" ? (q?.matches ? "dark" : "light") : mode;
    };
    apply();
    q?.addEventListener?.("change", apply);
    return () => q?.removeEventListener?.("change", apply);
  }, [mode]);
}
function profile(email: string) {
  const key = "onebridge.user." + email.toLowerCase();
  const read = (field: string) => localStorage.getItem(key + "." + field);
  const nickname = read("nickname") ?? email.split("@")[0] ?? "";
  const initial = read("initial") ?? "";
  const color = colors.find((c) => c === read("color")) ?? colors[0];
  return { key, nickname, initial, color };
}
export function usePreferences(email = "") {
  const { i18n } = useTranslation();
  const [theme, showTheme] = useState(() => pref("onebridge.themeMode", modes));
  const [shortcut, setKey] = useState(() =>
    pref("onebridge.shortcut", shortcuts),
  );
  const [visible, setVisible] = useState(
    () => localStorage.getItem("onebridge.tray") !== "off",
  );
  const [globalReady, ready] = useState(false);
  const [user, update] = useState(() => profile(email));
  useLayoutEffect(() => update(profile(email)), [email]);
  useScheme(theme);
  useEffect(() => {
    let active = true;
    void shell("shortcut", { binding: shortcut })
      .then(() => {
        if (active) ready(true);
      })
      .catch(() => {
        if (active) ready(false);
      });
    return () => {
      active = false;
    };
  }, [shortcut]);
  useEffect(() => {
    void shell("visibility", { visible }).catch(() => {});
  }, [visible]);
  const name = user.nickname.trim() || email.split("@")[0] || "OneBridge";
  const initials = Array.from(
    user.initial.trim() ||
      name
        .split(/[\s._-]+/)
        .map((x) => x[0])
        .join("") ||
      name,
  )
    .slice(0, 2)
    .join("")
    .toUpperCase()
    .slice(0, 4);
  return {
    user,
    name,
    initials,
    theme,
    visible,
    globalReady,
    shortcut,
    language:
      i18n.language in languages
        ? (i18n.language as keyof typeof languages)
        : ("en" as const),
    setUser(field: "nickname" | "color" | "initial", value: string) {
      localStorage.setItem(user.key + "." + field, value);
      update((prev) => ({ ...prev, [field]: value }));
    },
    setTheme(value: Mode) {
      localStorage.setItem("onebridge.themeMode", value);
      showTheme(value);
    },
    async setLanguage(language: keyof typeof languages) {
      const settings = await settingsApi.get();
      await settingsApi.save({ ...settings, language });
      await syncLanguageFromSettings(language);
    },
    async toggleTray(value: boolean) {
      await shell("visibility", { visible: value });
      localStorage.setItem("onebridge.tray", value ? "on" : "off");
      setVisible(value);
    },
    async bind(binding: Binding) {
      await shell("shortcut", { binding });
      localStorage.setItem("onebridge.shortcut", binding);
      setKey(binding);
      ready(true);
    },
  };
}

export function commandKey(e: KeyboardEvent, shortcut: Binding) {
  const primary = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (shortcut === "space")
    return (
      e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === "Space"
    );
  if (!primary || e.altKey) return false;
  return (
    (shortcut === "search" && !e.shiftKey && e.key.toLowerCase() === "k") ||
    (shortcut === "palette" && e.shiftKey && e.key.toLowerCase() === "p")
  );
}
