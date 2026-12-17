import React, { useState, useRef, useLayoutEffect, useEffect } from "react";
import ReactDOM from "react-dom/client";
import { listen } from "@tauri-apps/api/event";
import "../index.css";
import "./tray-panel.css";
import "../components/OneBridgeWindow.css";
import "../components/onebridge/Workspace.css";
import { FrontendErrorBoundary } from "@/components/FrontendErrorBoundary";
import { installGlobalErrorHandlers } from "@/lib/frontendLogger";
import { disableContextMenu } from "@/lib/disableContextMenu";
import { Widget, type WidgetData } from "../components/onebridge/Widget";
import { shell, useScheme } from "../components/onebridge/Preferences";
import {
  trayPanelApi,
  SHOW_EVENT,
  HIDE_EVENT,
  type PanelPlacement,
} from "./api";

installGlobalErrorHandlers();
disableContextMenu();

function Menu() {
  const [placement, place] = useState<PanelPlacement | null>(null);
  const [view, update] = useState<WidgetData | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useScheme(view?.theme ?? "system");
  useEffect(() => {
    let live = true,
      revision = 0,
      shown = false;
    async function load() {
      const n = ++revision;
      const next = await shell<WidgetData | null>("read_widget");
      if (live && n === revision) update(next);
    }
    const listeners = [
      listen<PanelPlacement>(SHOW_EVENT, (e) => {
        shown = true;
        place(e.payload);
        void load();
      }),
      listen(HIDE_EVENT, () => {
        shown = true;
        place(null);
      }),
      listen("onebridge-widget", () => void load()),
    ];
    void trayPanelApi.placement().then((p) => {
      if (live && !shown) place(p);
    });
    void load();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") void trayPanelApi.hide();
    };
    window.addEventListener("keydown", key);
    return () => {
      live = false;
      window.removeEventListener("keydown", key);
      for (const off of listeners) void off.then((fn) => fn());
    };
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!placement || !el || !view) return;
    const fit = () => {
      const {
        seq,
        platform,
        scaleFactor,
        mainWidth: width,
        edge,
        boundsTop,
        boundsBottom,
      } = placement;
      const ratio =
        platform === "macos" ? 1 : (window.devicePixelRatio || 1) / scaleFactor;
      el.style.width = width / ratio + "px";
      el.style.maxHeight = (boundsBottom - boundsTop) / ratio + "px";
      const height = Math.ceil(el.getBoundingClientRect().height * ratio);
      const top = Math.max(
        boundsTop,
        Math.min(boundsBottom - height, edge === "top" ? 0 : -height),
      );
      const dark = document.documentElement.dataset.obScheme === "dark";
      void trayPanelApi.layout({
        seq,
        width,
        height,
        offsetX: 0,
        offsetY: top,
        cards: [{ x: 0, y: 0, width, height }],
        dark,
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [placement, view]);
  return placement && view ? (
    <div ref={ref} style={{ overflowY: "auto" }}>
      <Widget
        key={placement.seq}
        data={view}
        actions={{
          onShow: () => void shell("open_main"),
          onQuit: () => void shell("quit"),
          onChoose: (tool, model) =>
            void shell("pick", { tool, model }).catch(() => shell("open_main")),
        }}
      />
    </div>
  ) : null;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <FrontendErrorBoundary>
      <Menu />
    </FrontendErrorBoundary>
  </React.StrictMode>,
);
