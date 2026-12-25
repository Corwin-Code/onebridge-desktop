import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatUnits,
  friendlyError,
  tools,
  useDesktop,
} from "@/components/OneBridgeExperience";
import { syncLanguageFromSettings } from "@/i18n";

const { invoke, refreshModels } = vi.hoisted(() => ({
  invoke: vi.fn(),
  refreshModels: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@/lib/windowActivity", () => ({
  subscribeWindowFocus: () => () => {},
}));
vi.mock("@/lib/onebridgeCatalog", () => ({
  usePublicCatalog: () => ({
    items: [
      { model_id: "a", tools: ["claude_code"] },
      { model_id: "b", tools: ["workbuddy", "codex_cli"] },
    ],
  }),
  refreshModels,
}));
beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  await syncLanguageFromSettings("zh");
});
describe("OneBridge desktop", () => {
  it("uses integer arithmetic for the exact value, fixed balance and tiny debits", () => {
    expect(formatUnits()).toBe("—");
    expect(formatUnits("0")).toBe("¥0.00");
    expect(formatUnits("199400480")).toBe("¥1.9940048");
    expect(formatUnits("199400480", "balance")).toBe("¥1.99");
    expect(formatUnits("199500000", "balance")).toBe("¥2.00");
    expect(formatUnits("8640000000", "balance")).toBe("¥86.40");
    expect(formatUnits("9007199254740993")).toBe("¥90071992.54740993");
    expect(formatUnits("15456", "micro")).toBe("¥0.0002");
    expect(formatUnits("1", "micro")).toBe("< ¥0.0001");
    expect(formatUnits("1000000", "micro")).toBe("¥0.01");
  });
  it("keeps completed tools, retries only failed tools and updates existing bindings without rotation", async () => {
    const done = new Set<string>();
    let fail = true;
    const ops: object[] = [];
    invoke.mockImplementation(async (_, { request: r }) => {
      switch (r.action) {
        case "local":
          return {
            signed_in: true,
            ...Object.fromEntries(
              tools.map((k) => [k, { managed: done.has(k) }]),
            ),
          };
        case "workspace":
          return { installation: "local" };
        case "bindings":
          return {
            items: [...done].map((tool) => ({
              installation_id: "local",
              tool,
              binding_id: tool,
              status: "active",
            })),
          };
        case "summary":
          return { available_units: "100000000" };
        case "profile":
          return {
            routes: tools.map((tool) => ({
              tool,
              model: tool === "claude_code" ? "a" : "b",
            })),
          };
        case "environment":
          return {};
        case "takeover":
          ops.push(r);
          if (fail && r.tool === "codex_cli") throw Error("secret diagnostic");
          done.add(r.tool);
          break;
        case "update_model":
          ops.push(r);
          break;
        default:
          throw Error("unexpected " + r.action);
      }
    });
    const { result } = renderHook(useDesktop);
    await waitFor(() => expect(result.current.signed).toBe(true));
    const connect = () =>
      act(async () => {
        await result.current.connect([...tools]);
      });
    await connect();
    expect(result.current.count).toBe(2);
    expect(result.current.message).not.toContain("secret diagnostic");
    expect(ops).toEqual(
      tools.map((tool) => ({
        action: "takeover",
        tool,
        model: tool === "claude_code" ? "a" : "b",
        expected: null,
      })),
    );
    fail = false;
    await connect();
    expect(ops).toHaveLength(4);
    expect(ops[3]).toEqual(ops[1]);
    expect(result.current.count).toBe(3);
    await connect();
    expect(ops.slice(4)).toEqual(
      tools.map((tool) => ({
        action: "update_model",
        tool,
        model: tool === "claude_code" ? "a" : "b",
        expected: tool,
      })),
    );
  });
  it("requires sign-in before a new binding and never submits a retired selection", async () => {
    invoke.mockImplementation(async (_, { request: r }) =>
      r.action === "local" ? { signed_in: false } : {},
    );
    const { result } = renderHook(useDesktop);
    await waitFor(() => expect(result.current.local).toBeTruthy());
    await act(async () => {
      await result.current.connect(["workbuddy"]);
    });
    expect(result.current.modal).toEqual({
      kind: "login",
      connect: ["workbuddy"],
    });
    await expect(
      result.current.write("workbuddy", "retired"),
    ).rejects.toThrow();
    expect(
      invoke.mock.calls.some((c) => c[1].request.action === "takeover"),
    ).toBe(false);
  });
  it("explains named conflicts and keeps other native text private", () => {
    const generic = friendlyError(Error("secret diagnostic /Users/someone"));
    expect(generic).not.toContain("secret");
    expect(friendlyError("toString")).toBe(generic);
    expect(friendlyError(Error("claude_api_key_helper"))).toContain(
      "apiKeyHelper",
    );
    expect(friendlyError("device_key_present")).toContain("设备密钥");
    expect(friendlyError("config_modified")).not.toBe(generic);
    expect(friendlyError("binding_exists")).toBe(
      friendlyError("binding_changed"),
    );
    expect(friendlyError("binding_changed")).not.toBe(generic);
  });
  it("revokes without restoring when the managed file was changed", async () => {
    const restores: object[] = [];
    invoke.mockImplementation(async (_, { request: r }) => {
      switch (r.action) {
        case "local":
          return { signed_in: true, claude_code: { managed: true } };
        case "workspace":
          return {
            installation: "local",
            claude_code: { binding: "held", conflict: true },
          };
        case "bindings":
          return {
            items: [
              {
                installation_id: "local",
                tool: "claude_code",
                binding_id: "held",
                status: "active",
              },
            ],
          };
        case "summary":
          return { available_units: "100000000" };
        case "profile":
          return { routes: [] };
        case "environment":
          return {};
        case "restore":
          restores.push(r);
          return { restored: false, revoked: true };
        default:
          throw Error("unexpected " + r.action);
      }
    });
    const { result } = renderHook(useDesktop);
    await waitFor(() =>
      expect(result.current.workspace.claude_code?.conflict).toBe(true),
    );
    act(() => result.current.disconnect("claude_code"));
    const modal = result.current.modal;
    if (modal?.kind !== "confirm") throw Error("no confirmation");
    expect(modal.label).toBe("保留文件并撤销");
    await act(async () => {
      await modal.accept();
    });
    expect(restores).toEqual([
      { action: "restore", tool: "claude_code", keep_modified: true },
    ]);
    expect(result.current.message).toContain("本机文件保持原样");
  });
});
