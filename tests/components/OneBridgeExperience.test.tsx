import { syncLanguageFromSettings } from "@/i18n";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    const view = render(<OneBridgeExperience />);
    await screen.findByText("Claude Code");
    expect(screen.getByText("Codex CLI")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "专业版" }));
    expect(screen.getByText("Professional providers")).toBeTruthy();
    expect(localStorage.getItem("onebridge.experienceMode")).toBe(
      "professional",
    );
    view.unmount();
    render(<OneBridgeExperience />);
    fireEvent.click(screen.getByRole("button", { name: "简洁版" }));
    await waitFor(() =>
      expect(localStorage.getItem("onebridge.experienceMode")).toBe("simple"),
    );
  });
  it("distinguishes zero, unknown and exact eight-place units", () => {
    expect(formatUnits("0")).toBe("¥0.00");
    expect(formatUnits()).toBe("未知");
    expect(formatUnits("10000000000")).toBe("¥100.00");
    expect(formatUnits("9007199254740993")).toBe("¥90071992.54740993");
  });
});
