import { act, renderHook } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { useUpdate } from "@/contexts/UpdateContext";
import { downloadsUrl } from "@/lib/updater";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
describe("OneBridge manual release check", () => {
  it("does nothing on startup and shares a single user-initiated metadata check", async () => {
    const { result } = renderHook(useUpdate);
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockResolvedValueOnce({
      current_version: "1.0.0",
      latest_version: "1.1.0",
      highlights: ["News"],
      download_url: downloadsUrl,
      update_available: true,
    });
    await act(async () => {
      await Promise.all([
        result.current.checkUpdate(),
        result.current.checkUpdate(),
      ]);
    });
    expect(result.current.hasUpdate).toBe(true);
    expect(result.current.release?.highlights).toEqual(["News"]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("onebridge_action", {
      request: { action: "desktop_version" },
    });
  });
  it("never opens external fallback pages or installs after a failed check", async () => {
    invoke.mockClear().mockResolvedValueOnce({
      update_available: true,
      download_url: "https://example.invalid/install",
    });
    const { result } = renderHook(useUpdate);
    await act(async () => {
      await expect(result.current.checkUpdate()).rejects.toThrow(
        "invalid_version",
      );
    });
    expect(result.current.release).toBeUndefined();
    expect(result.current.isChecking).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
