import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import i18n from "@/i18n";
import { settingsApi } from "@/lib/api/settings";
import { mcpApi } from "@/lib/api/mcp";
import { providersApi } from "@/lib/api/providers";
import { OneBridgeLogin } from "./OneBridgeLogin";
import { Simple } from "./OneBridgeExperience";
import App from "../App";
import {
  currentCatalog,
  refreshModels,
  usePublicCatalog,
} from "@/lib/onebridgeCatalog";

const tools = ["claude_code", "codex_cli", "workbuddy"] as const;
type Tool = (typeof tools)[number];
type Local = Partial<Record<Tool, { managed: boolean }>> & {
  origin?: string;
  signed_in?: boolean;
  requires_2fa?: boolean;
};
type Route = { tool: Tool; model: string };
type Usage = {
  tool: Tool;
  model: string;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  charged_units?: string;
};
type Binding = { label?: string; tool: Tool; status: string };
const call = <T,>(action: string, fields: object = {}) =>
  invoke<T>("onebridge_action", { request: { action, ...fields } });
type Panel = "auth" | "billing" | "devices" | "providers" | "extensions";

export default function OneBridgeWindow() {
  const frame = useRef<HTMLIFrameElement>(null);
  const channel = useRef<MessagePort | null>(null);
  const catalog = usePublicCatalog();
  useEffect(() => {
    if (catalog !== undefined) channel.current?.postMessage({ catalog });
  }, [catalog]);
  const busy = useRef(false);
  const generation = useRef(0);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [second, setSecond] = useState(false);
  const [lang, setLang] = useState(
    i18n.language.startsWith("en") ? "en" : "zh",
  );
  const reload = useCallback(async () => {
    const version = ++generation.current;
    const local = await call<Local>("local");
    const [summary, bindings, providers, mcp] = await Promise.all([
      local.signed_in
        ? call<{
            available_units: string;
            held_units: string;
            recent_usage: Usage[];
          }>("summary")
        : undefined,
      local.signed_in ? call<{ items: Binding[] }>("bindings") : undefined,
      Promise.all(
        (["claude", "codex"] as const).map(async (tool) =>
          Object.values(
            await providersApi
              .getAll(tool)
              .catch(
                () => ({}) as Awaited<ReturnType<typeof providersApi.getAll>>,
              ),
          ).map((p) => ({
            name: p.name,
            tool,
          })),
        ),
      ),
      mcpApi.getAllServers().catch(() => ({})),
    ]);
    if (version !== generation.current) return;
    setSecond(Boolean(local.requires_2fa));
    channel.current?.postMessage({
      snapshot: {
        local: Object.fromEntries(
          tools.map((t) => [t, { managed: local[t]?.managed === true }]),
        ),
        origin: local.origin,
        available: summary?.available_units,
        held: summary?.held_units,
        recent: summary?.recent_usage ?? [],
        bindings:
          bindings?.items.map(({ label, tool, status }) => ({
            label,
            tool,
            status,
          })) ?? [],
        providers: providers.flat(),
        extensions: Object.keys(mcp),
      },
    });
  }, []);
  useEffect(
    () => () => {
      generation.current++;
      channel.current?.close();
    },
    [],
  );
  const notify = (message: string) =>
    channel.current?.postMessage({ notice: message });
  function loaded() {
    channel.current?.close();
    const ports = new MessageChannel();
    channel.current = ports.port1;
    ports.port1.onmessage = async ({ data }) => {
      try {
        if (data.name === "refreshModels") {
          await refreshModels();
          return;
        }
        if (data.name === "support") {
          await settingsApi.openExternal(
            "https://onebridge.site/pricing?chat=1",
          );
          return;
        }
        if (data.name === "ready") {
          if (currentCatalog() !== undefined)
            ports.port1.postMessage({ catalog: currentCatalog() });
          await reload();
          return;
        }
        if (
          data.name === "preference" &&
          ["zh", "en"].includes(data.fields?.value) &&
          data.fields.key === "lang"
        ) {
          setLang(data.fields.value);
          await i18n.changeLanguage(data.fields.value);
          return;
        }
        if (data.name === "web") {
          await settingsApi.openExternal(
            "https://api.onebridge.site/dashboard",
          );
          return;
        }
        if (
          ["auth", "billing", "devices", "providers", "extensions"].includes(
            data.name,
          )
        ) {
          const local = await call<Local>("local");
          setPanel(
            data.name === "auth" && local.signed_in ? "devices" : data.name,
          );
          return;
        }
        if (data.name !== "connect" || busy.current) return;
        busy.current = true;
        try {
          const local = await call<Local>("local");
          if (!local.signed_in) {
            setSecond(Boolean(local.requires_2fa));
            setPanel("auth");
            return;
          }
          const { routes } = await call<{ routes: Route[] }>("profile");
          const results: string[] = [];
          for (const tool of tools) {
            if (local[tool]?.managed) continue;
            const selected = data.fields?.models?.[tool];
            const available = currentCatalog()?.items.some(
              (m) => m.model_id === selected && m.tools.includes(tool),
            );
            const route =
              available &&
              routes.find((r) => r.tool === tool && r.model === selected);
            if (!selected) continue;
            if (!route) {
              void refreshModels();
              results.push(tool + " · " + i18n.t("onebridge.noRoute"));
              continue;
            }
            try {
              await call("takeover", {
                tool,
                model: route.model,
                expected: null,
              });
              results.push(
                tool +
                  " · " +
                  i18n.t(
                    tool === "codex_cli"
                      ? "onebridge.restartCodex"
                      : "onebridge.installed",
                  ),
              );
            } catch (e) {
              void refreshModels();
              results.push(tool + " · " + String(e));
            }
          }
          if (results.length) notify(results.join(" · "));
          await reload();
        } finally {
          busy.current = false;
        }
      } catch (e) {
        notify(String(e));
      }
    };
    ports.port1.start();
    frame.current?.contentWindow?.postMessage(
      "onebridge-window",
      location.origin,
      [ports.port2],
    );
  }
  function close() {
    setPanel(null);
    void reload().catch((e) => notify(String(e)));
  }
  return (
    <div className="h-screen w-full bg-white">
      <iframe
        ref={frame}
        onLoad={loaded}
        title="OneBridge Desktop"
        src="./window/index.html"
        className="block h-full w-full border-0"
      />
      {panel && (
        <dialog
          open
          className="fixed inset-0 z-50 m-auto max-h-[90vh] w-[min(94vw,65rem)] overflow-auto rounded-3xl border bg-white p-6 text-stone-900 shadow-2xl"
          onCancel={close}
        >
          <button
            type="button"
            className="mb-4 rounded-xl border px-4 py-2"
            onClick={close}
          >
            {lang === "en" ? "Close" : "关闭"}
          </button>
          {panel === "auth" ? (
            <OneBridgeLogin requiresSecondFactor={second} onLogin={close} />
          ) : panel === "providers" || panel === "extensions" ? (
            <App />
          ) : (
            <Simple onPro={() => setPanel("providers")} />
          )}
        </dialog>
      )}
    </div>
  );
}
