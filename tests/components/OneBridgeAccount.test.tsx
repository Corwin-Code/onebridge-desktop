import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, it, expect, vi } from "vitest";
import { useAccountProfile, safeAvatar } from "@/components/onebridge/Account";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const email = "one@example.test";
const avatar = "data:image/webp;base64,eA==";
const key = "onebridge.user." + email;
function later() {
  let finish!: (data: unknown) => void;
  const result = new Promise((resolve) => {
    finish = resolve;
  });
  return { finish, result };
}
beforeEach(() => {
  invoke.mockReset();
  localStorage.clear();
});
describe("account profile synchronization", () => {
  it("pulls on login and focus, saves one field at a time, and keeps confirmed values on failure", async () => {
    invoke.mockResolvedValue({ nickname: "Lin", avatar });
    const { result } = renderHook(() => useAccountProfile(email));
    await waitFor(() => expect(result.current.user.avatar).toBe(avatar));
    expect(localStorage.getItem(key + ".nickname")).toBe("Lin");
    invoke.mockResolvedValueOnce({ nickname: "Web", avatar: "" });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(invoke).toHaveBeenLastCalledWith("onebridge_action", {
      request: {
        action: "account",
        email,
        operation: { kind: "profile", passive: true },
      },
    });
    expect(result.current.user.nickname).toBe("Web");
    expect(localStorage.getItem(key + ".avatar")).toBeNull();
    invoke.mockResolvedValueOnce(null);
    await act(async () => {
      await result.current.setUser("avatar", avatar);
    });
    expect(invoke).toHaveBeenLastCalledWith("onebridge_action", {
      request: {
        action: "account",
        email,
        operation: { kind: "avatar", avatar },
      },
    });
    expect(result.current.user.nickname).toBe("Web");
    invoke.mockRejectedValueOnce(Error("offline"));
    await act(async () => {
      await expect(result.current.setUser("nickname", "lost")).rejects.toThrow(
        "offline",
      );
    });
    expect(result.current.user.nickname).toBe("Web");
    expect(localStorage.getItem(key + ".nickname")).toBe("Web");
  });
  it("does not let a slow GET overwrite a later PATCH or mix profiles when a login changes", async () => {
    const slow = later(),
      write = later();
    invoke.mockReturnValueOnce(slow.result).mockResolvedValueOnce(null);
    const { result, rerender } = renderHook(
      (login: string) => useAccountProfile(login),
      { initialProps: email },
    );
    await act(async () => {
      await result.current.setUser("nickname", "Desktop");
    });
    await act(async () => {
      slow.finish({ nickname: "Older", avatar });
      await slow.result;
    });
    expect(result.current.user.nickname).toBe("Desktop");
    invoke
      .mockReturnValueOnce(write.result)
      .mockResolvedValue({ nickname: "Other", avatar: "" });
    const pending = result.current.setUser("avatar", avatar);
    rerender("two@example.test");
    await waitFor(() => expect(result.current.user.nickname).toBe("Other"));
    await act(async () => {
      write.finish(null);
      await pending;
    });
    expect(result.current.user.avatar).toBe("");
    expect(
      localStorage.getItem("onebridge.user.two@example.test.avatar"),
    ).toBeNull();
    invoke.mockClear();
    rerender("");
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(invoke).not.toHaveBeenCalled();
    expect(result.current.user.nickname).toBe("");
  });
  it("does not load remote, oversized or active avatars", () => {
    for (const value of [
      null,
      "https://example.invalid/a",
      "data:image/svg+xml;base64,eA==",
      "data:image/png;base64," + "a".repeat(140000),
    ])
      expect(safeAvatar(value)).toBe("");
  });
});
