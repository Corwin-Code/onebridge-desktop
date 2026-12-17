import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncLanguageFromSettings } from "@/i18n";
import OneBridgeWindow from "@/components/OneBridgeWindow";

const ipc = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ipc);
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@/App", () => ({ default: () => null }));
vi.mock("@/components/OneBridgeExperience", () => ({ Simple: () => null }));
vi.mock("@/lib/api/providers", () => ({
  providersApi: { getAll: async () => ({}) },
}));
vi.mock("@/lib/api/mcp", () => ({
  mcpApi: { getAllServers: async () => ({}) },
}));
vi.mock("@/lib/onebridgeCatalog", () => {
  const catalog = {
    items: [
      { model_id: "one", tools: ["codex_cli", "workbuddy"] },
      { model_id: "two", tools: ["claude_code"] },
    ],
  };
  return {
    currentCatalog: () => catalog,
    usePublicCatalog: () => catalog,
    refreshModels: vi.fn(),
  };
});
const port = {
  start: vi.fn(),
  close: vi.fn(),
  postMessage: vi.fn(),
  onmessage: undefined as undefined | ((e: { data: unknown }) => Promise<void>),
};
async function dispatch(name: string, fields: object = {}) {
  await act(async () => {
    await port.onmessage!({ data: { name, fields } });
  });
}
beforeEach(async () => {
  await syncLanguageFromSettings("zh");
  ipc.invoke.mockReset();
  port.postMessage.mockClear();
  vi.stubGlobal(
    "MessageChannel",
    class {
      port1 = port;
      port2 = {};
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function openShell(signedIn: boolean) {
  ipc.invoke.mockImplementation(async (_cmd, { request }) => {
    switch (request.action) {
      case "local":
        return { signed_in: signedIn };
      case "profile":
        return {
          contract_version: "0.1.0-draft.4",
          routes: [
            { tool: "claude_code", model: "two" },
            { tool: "codex_cli", model: "one" },
            { tool: "workbuddy", model: "one" },
          ],
        };
      case "bindings":
        return { items: [] };
      case "summary":
        return {
          available_units: "120000000",
          held_units: "45000000",
          recent_usage: [],
        };
      case "auth_methods":
        return {
          email_code: true,
          password: true,
          oauth_providers: ["google", "github"],
        };
      case "auth_result":
        return null;
      case "takeover":
        return {};
      default:
        throw new Error("Unexpected IPC");
    }
  });
  render(<OneBridgeWindow />);
  const frame = screen.getByTitle("OneBridge Desktop");
  expect(frame.getAttribute("src")).toBe("./window/index.html");
  fireEvent.load(frame);
}

describe("Tauri window", () => {
  it("opens a modal over the window for login and closes by keyboard or close button", async () => {
    openShell(false);
    await dispatch("auth");
    const dialog = await screen.findByRole("dialog", { name: /OneBridge/ });
    expect(dialog.parentElement).toBe(document.body);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("textbox")),
    );
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await dispatch("connect");
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("opens account switching in the same modal without discarding the current session", async () => {
    openShell(true);
    await dispatch("auth");
    expect(await screen.findByRole("textbox")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      ipc.invoke.mock.calls.map(([, args]) => args.request.action),
    ).not.toContain("logout");
  });
  it("connects all three selected tools and exposes only the available amount to the toolbar", async () => {
    openShell(true);
    const models = { claude_code: "two", codex_cli: "one", workbuddy: "one" };
    await dispatch("connect", { models });
    const takeovers = ipc.invoke.mock.calls
      .map(([, args]) => args.request)
      .filter((r) => r.action === "takeover");
    expect(takeovers).toEqual(
      Object.entries(models).map(([tool, model]) => ({
        action: "takeover",
        tool,
        model,
        expected: null,
      })),
    );
    const snapshot = port.postMessage.mock.calls.find(
      ([event]) => event.snapshot,
    )?.[0].snapshot;
    expect(snapshot.available).toBe("120000000");
    expect(snapshot).not.toHaveProperty("held");
  });
});
