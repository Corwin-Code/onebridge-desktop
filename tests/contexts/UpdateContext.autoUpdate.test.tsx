import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UpdateProvider, useUpdate } from "@/contexts/UpdateContext";

const mocks = vi.hoisted(() => ({
  status: {
    supported: true,
    enabled: false,
    downloading: false,
    ready: null as { version: string } | null,
    routingInUse: false,
  },
  checkForUpdate: vi.fn(),
  downloadAppUpdate: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock("@/lib/api/settings", () => ({
  settingsApi: {
    // 每次返回新对象，和真实 IPC 一样
    getAutoUpdateStatus: vi.fn(async () => ({
      ...mocks.status,
      ready: mocks.status.ready ? { ...mocks.status.ready } : null,
    })),
    downloadAppUpdate: mocks.downloadAppUpdate,
  },
}));

vi.mock("@/lib/updater", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/updater")>()),
  checkForUpdate: mocks.checkForUpdate,
}));

let ctx: ReturnType<typeof useUpdate>;
function Probe() {
  ctx = useUpdate();
  return (
    <div data-testid="probe">
      {String(ctx.hasUpdate)}:{ctx.updateInfo?.availableVersion ?? "-"}
    </div>
  );
}

describe("UpdateProvider auto update", () => {
  beforeEach(() => {
    vi.useRealTimers();
    mocks.status.ready = null;
    mocks.status.enabled = false;
    mocks.status.downloading = false;
    mocks.checkForUpdate.mockReset();
    mocks.downloadAppUpdate.mockReset();
    mocks.downloadAppUpdate.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const available = (version: string) => ({
    status: "available",
    info: { currentVersion: "4.0.0", availableVersion: version },
  });

  it.each([true, false])(
    "never queries or downloads on launch with saved toggle %s",
    async (enabled) => {
      vi.useFakeTimers();
      vi.stubEnv("DEV", false);
      mocks.status.enabled = enabled;
      mocks.checkForUpdate.mockResolvedValue(available("4.1.0"));
      const mount = () =>
        render(
          <UpdateProvider>
            <Probe />
          </UpdateProvider>,
        );
      const view = mount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000 + 61_000);
      });
      view.unmount();
      mount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(61_000);
      });
      expect(mocks.checkForUpdate).not.toHaveBeenCalled();
      expect(mocks.downloadAppUpdate).not.toHaveBeenCalled();
      expect(screen.getByTestId("probe")).toHaveTextContent("false:-");
    },
  );

  it("reads an already downloaded package without a network recheck", async () => {
    mocks.status.enabled = true;
    mocks.status.ready = { version: "4.1.0" };
    render(
      <UpdateProvider>
        <Probe />
      </UpdateProvider>,
    );
    await waitFor(() => expect(ctx.readyUpdate?.version).toBe("4.1.0"));
    for (let i = 0; i < 3; i++)
      await act(async () => {
        await ctx.refreshAutoUpdate();
      });
    expect(screen.getByTestId("probe")).toHaveTextContent("true:4.1.0");
    expect(mocks.checkForUpdate).not.toHaveBeenCalled();
    expect(mocks.downloadAppUpdate).not.toHaveBeenCalled();
  });

  it("checks only on explicit request and never starts a download by itself", async () => {
    mocks.status.enabled = true;
    mocks.checkForUpdate.mockResolvedValue(available("4.1.0"));
    render(
      <UpdateProvider>
        <Probe />
      </UpdateProvider>,
    );
    await act(async () => {
      await ctx.checkUpdate();
    });
    expect(mocks.checkForUpdate).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("probe")).toHaveTextContent("true:4.1.0");
    expect(mocks.downloadAppUpdate).not.toHaveBeenCalled();
  });
});
