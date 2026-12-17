import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { subscribeWindowFocus } from "./windowActivity";

export type PublicModel = {
  model_id: string;
  display_name: string;
  family: string;
  tools: string[];
  input_price_cny: string;
  cache_read_price_cny: string;
  output_price_cny: string;
};
export type Catalog = {
  catalog_version: number;
  currency: "CNY";
  per_tokens: 1000000;
  items: PublicModel[];
};
type Response = { unchanged: true } | { etag: string; catalog: Catalog };
type Listener = () => void;
const pollInterval = 10 * 60_000;
const focusInterval = 5 * 60_000;

// All desktop views share an in-memory representation, its validator and
// one event stream. No credentials or model prices go to persistent storage.
export function createCatalogReader(
  read: (etag?: string) => Promise<Response>,
  watch: (version: number) => Promise<number>,
) {
  let catalog: Catalog | null | undefined;
  let tag: string | undefined;
  let pending: Promise<void> | undefined;
  let last = 0,
    watching = false,
    queued = false;
  let retry: number | undefined,
    timer: number | undefined,
    offFocus: (() => void) | undefined;
  const listeners = new Set<Listener>();
  function publish(value: Catalog | null) {
    catalog = value;
    for (const listener of listeners) listener();
  }
  async function observe() {
    if (!listeners.size || !catalog || watching || retry !== undefined) return;
    watching = true;
    try {
      const observed = catalog.catalog_version;
      const next = await watch(observed);
      if (!Number.isSafeInteger(next) || next < 0) throw Error();
      if (listeners.size && catalog?.catalog_version !== next) {
        if (pending) queued = true;
        await refresh();
        // A failed read after a version event must not spin on the same event.
        if (catalog?.catalog_version === observed) throw Error();
      }
    } catch {
      if (listeners.size)
        retry = window.setTimeout(() => {
          retry = undefined;
          void observe();
        }, 60_000);
    } finally {
      watching = false;
      if (listeners.size && retry === undefined) void observe();
    }
  }
  async function fetchOnce() {
    last = Date.now();
    try {
      const result = await read(tag);
      if ("unchanged" in result) {
        if (!catalog) throw Error();
      } else {
        const { catalog: next, etag } = result;
        if (
          !etag ||
          next?.currency !== "CNY" ||
          next.per_tokens !== 1000000 ||
          !Number.isSafeInteger(next.catalog_version) ||
          !Array.isArray(next.items)
        )
          throw Error();
        tag = etag;
        publish(next);
      }
      last = Date.now();
    } catch {
      if (!catalog) publish(null);
    }
  }
  function refresh(): Promise<void> {
    if (!pending)
      pending = fetchOnce().finally(() => {
        pending = undefined;
        if (queued) {
          queued = false;
          return refresh();
        }
        void observe();
      });
    return pending;
  }
  function subscribe(listener: Listener) {
    listeners.add(listener);
    if (listeners.size === 1) {
      void refresh();
      timer = window.setInterval(refresh, pollInterval);
      offFocus = subscribeWindowFocus(() => {
        if (Date.now() - last >= focusInterval) void refresh();
      });
    }
    return () => {
      listeners.delete(listener);
      if (!listeners.size) {
        offFocus?.();
        window.clearInterval(timer);
        window.clearTimeout(retry);
        retry = undefined;
      }
    };
  }
  return { refresh, subscribe, snapshot: () => catalog };
}

const reader = createCatalogReader(
  (etag) =>
    invoke("onebridge_action", {
      request: { action: "catalog", etag: etag ?? null },
    }),
  (version) =>
    invoke("onebridge_action", {
      request: { action: "watch_catalog", version },
    }),
);
export const refreshModels = reader.refresh;
export const currentCatalog = reader.snapshot;
export function usePublicCatalog() {
  return useSyncExternalStore(reader.subscribe, reader.snapshot);
}
