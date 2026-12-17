import { beforeEach, describe, expect, it, vi } from "vitest";

const warning = vi.fn();
const success = vi.fn();
const getModelsDevSyncConfig = vi.fn();
const saveModelsDevSyncConfig = vi.fn();

vi.mock("@/lib/toast", () => ({
  toast: { warning, success, error: vi.fn() },
}));
vi.mock("@/lib/api/usage", () => ({
  usageApi: { getModelsDevSyncConfig, saveModelsDevSyncConfig },
}));

async function load() {
  vi.resetModules();
  return import("@/lib/backgroundTaskNotice");
}

type Options = { action: { onClick: () => void }; description: string };
const lastOptions = () => warning.mock.calls.at(-1)?.[1] as Options;

describe("notifyModelImportFailed", () => {
  beforeEach(() => {
    warning.mockReset();
    success.mockReset();
    getModelsDevSyncConfig.mockReset();
    saveModelsDevSyncConfig.mockReset();
    localStorage.clear();
  });

  it("summarizes connection failures without exposing URLs or duplicating notices", async () => {
    const { notifyModelImportFailed } = await load();
    const error = new Error(
      "error sending request for url (https://updates.invalid/example)",
    );
    notifyModelImportFailed(error);
    notifyModelImportFailed(error);
    const { default: i18n } = await import("@/i18n");
    expect(warning).toHaveBeenCalledTimes(1);
    expect(lastOptions().description).toContain(
      i18n.t("backgroundTask.networkError"),
    );
    expect(lastOptions().description).not.toMatch(/https?:|updates\.invalid/i);
  });

  it("turns off models.dev auto sync from the notice", async () => {
    const config = {
      autoSyncEnabled: true,
      includeCommonModels: true,
      selectedModelKeys: ["a"],
      excludedCommonModelKeys: [],
      lastSyncAt: null,
      lastSyncError: null,
    };
    getModelsDevSyncConfig.mockResolvedValue({ config, configPath: "/x" });
    saveModelsDevSyncConfig.mockResolvedValue(undefined);

    const { notifyModelImportFailed } = await load();
    notifyModelImportFailed("offline");
    lastOptions().action.onClick();

    await vi.waitFor(() => expect(success).toHaveBeenCalled());
    expect(saveModelsDevSyncConfig).toHaveBeenCalledWith({
      ...config,
      autoSyncEnabled: false,
    });
  });
});
