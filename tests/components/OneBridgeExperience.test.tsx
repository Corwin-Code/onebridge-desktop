import { ThemeProvider } from "@/components/theme-provider";
import { syncLanguageFromSettings } from "@/i18n";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OneBridgeExperience, {
  formatUnits,
} from "@/components/OneBridgeExperience";
const calls = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: calls.invoke }));
vi.mock("@/App", () => ({ default: () => <h1>Professional providers</h1> }));
vi.mock("@/lib/api/settings", () => ({
  settingsApi: { openExternal: vi.fn() },
}));
beforeEach(async () => {
  await syncLanguageFromSettings("zh");
  localStorage.clear();
  calls.invoke.mockReset();
  calls.invoke.mockResolvedValue({
    configured: false,
    signed_in: false,
    claude_code: {},
    codex_cli: {},
  });
});
describe("OneBridge experience", () => {
  it("starts simple, switches to the upstream app and remembers the selected mode", async () => {
    const view = render(
      <ThemeProvider>
        <OneBridgeExperience />
      </ThemeProvider>,
    );
    await screen.findByText("Claude Code");
    expect(screen.getByText("Codex（CLI / 桌面端通用）")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "专业版" }));
    expect(screen.getByText("Professional providers")).toBeTruthy();
    expect(localStorage.getItem("onebridge.experienceMode")).toBe(
      "professional",
    );
    view.unmount();
    render(
      <ThemeProvider>
        <OneBridgeExperience />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "简洁版" }));
    await waitFor(() =>
      expect(localStorage.getItem("onebridge.experienceMode")).toBe("simple"),
    );
  });
  it("keeps the three appearance choices independent of tool configuration and mode", async () => {
    const media = Object.assign(new EventTarget(), {
      matches: false,
    });
    media.matches = false;
    const original = window.matchMedia;
    window.matchMedia = () => media as unknown as MediaQueryList;
    try {
      render(
        <ThemeProvider>
          <OneBridgeExperience />
        </ThemeProvider>,
      );
      const dark = await screen.findByRole("button", { name: "深色" });
      expect(
        screen
          .getByRole("button", { name: "跟随系统" })
          .getAttribute("aria-pressed"),
      ).toBe("true");
      fireEvent.click(dark);
      expect(localStorage.getItem("onebridge.themeMode")).toBe("dark");
      expect(document.documentElement.classList.contains("dark")).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "浅色" }));
      media.matches = true;
      act(() => {
        media.dispatchEvent(new Event("change"));
      });
      expect(document.documentElement.classList.contains("light")).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "跟随系统" }));
      expect(document.documentElement.classList.contains("dark")).toBe(true);
      media.matches = false;
      act(() => {
        media.dispatchEvent(new Event("change"));
      });
      expect(document.documentElement.classList.contains("light")).toBe(true);
      expect(localStorage.getItem("onebridge.experienceMode")).toBeNull();
      expect(
        calls.invoke.mock.calls.filter(
          ([cmd, args]) =>
            cmd === "onebridge_action" &&
            !["local", "catalog", "watch_catalog"].includes(
              args.request.action,
            ),
        ),
      ).toEqual([]);
    } finally {
      window.matchMedia = original;
    }
  });
  it("connects tools independently, keeps successful changes, and retries only the other tool", async () => {
    const managed = { claude_code: false, codex_cli: false };
    const invoked: string[] = [];
    let blocked = true;
    calls.invoke.mockImplementation(async (cmd, args) => {
      if (cmd !== "onebridge_action") return;
      const req = args.request;
      switch (req.action) {
        case "local":
          return {
            configured: true,
            signed_in: true,
            ...Object.fromEntries(
              Object.entries(managed).map(([tool, value]) => [
                tool,
                { installed: false, managed: value },
              ]),
            ),
          };
        case "catalog":
          return {
            etag: '"1"',
            catalog: {
              currency: "CNY",
              per_tokens: 1000000,
              catalog_version: 1,
              items: [
                {
                  model_id: "fixture",
                  display_name: "Example",
                  tools: Object.keys(managed),
                  input_price_cny: "1.25",
                  cache_read_price_cny: "0.10",
                  output_price_cny: "2.25",
                },
              ],
            },
          };
        case "watch_catalog":
          return new Promise(() => {});
        case "profile":
          return {
            capabilities: [],
            topup_products: [],
            routes: Object.keys(managed).map((tool) => ({
              tool,
              model: "fixture",
              tariff_version: "v1",
            })),
          };
        case "summary":
          return { recent_usage: [] };
        case "bindings":
          return { items: [] };
        case "takeover":
          invoked.push(req.tool);
          expect(req.expected).toBeNull();
          if (req.tool === "codex_cli" && blocked)
            throw new Error("config_conflict");
          managed[req.tool as keyof typeof managed] = true;
          return;
        default:
          throw new Error("unexpected action");
      }
    });
    render(
      <ThemeProvider>
        <OneBridgeExperience />
      </ThemeProvider>,
    );
    const all = await screen.findByRole("button", { name: "一键接通全部工具" });
    await waitFor(() => expect(all).toBeEnabled());
    fireEvent.click(all);
    await screen.findByText(/config_conflict/);
    await screen.findByText("已接管");
    blocked = false;
    fireEvent.click(all);
    await screen.findByText("重启 Codex 生效");
    expect(invoked).toEqual(["claude_code", "codex_cli", "codex_cli"]);
  });
  it("distinguishes zero, unknown and exact eight-place units", () => {
    expect(formatUnits("0")).toBe("¥0.00");
    expect(formatUnits()).toBe("未知");
    expect(formatUnits("10000000000")).toBe("¥100.00");
    expect(formatUnits("9007199254740993")).toBe("¥90071992.54740993");
  });
});
