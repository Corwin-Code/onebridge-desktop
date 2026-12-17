import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DatabaseUpgrade } from "@/components/DatabaseUpgrade";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const source = (file: string) =>
  readFileSync(join(process.cwd(), file), "utf8");

describe("OneBridge offline startup", () => {
  it("does not mount an updater or schedule a native check", () => {
    expect(source("src/main.tsx")).not.toMatch(
      /UpdateProvider|checkForUpdate|plugin-updater|startAutoDownload/,
    );
    expect(source("src-tauri/src/lib.rs")).not.toMatch(
      /app_update::(?:spawn|download|check)|check_app_update_available/,
    );
    expect(source("src-tauri/src/lib.rs")).not.toMatch(
      /tauri_plugin_updater|install_update_and_restart|check_for_updates/,
    );
    expect(
      JSON.parse(source("src-tauri/tauri.conf.json")).plugins,
    ).not.toHaveProperty("updater");
    expect(source("src-tauri/capabilities/default.json")).not.toContain(
      "updater:",
    );
    for (const file of [
      "src/lib/updater.ts",
      "src/components/settings/AboutSection.tsx",
      "src/lib/whatsNew.ts",
      "src/components/DatabaseUpgrade.tsx",
      "src/components/shell/NewLayoutDialog.tsx",
    ]) {
      expect(source(file), file).not.toMatch(
        /github\.com\/[^"\s]+\/releases|plugin-updater|install_update_and_restart|check_for_updates/i,
      );
    }
  });

  it("opens database recovery locally without looking up a release", () => {
    render(
      <DatabaseUpgrade payload={{ db_version: 10, supported_version: 9 }} />,
    );
    expect(screen.getByText("dbUpgrade.title")).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("dbUpgrade.openReleases"));
    expect(invoke).toHaveBeenCalledWith("open_external", {
      url: "https://onebridge.site/downloads",
    });
  });

  it("ships no startup update notice in any locale", () => {
    for (const file of readdirSync("src/i18n/locales").filter((name) =>
      name.endsWith(".json"),
    )) {
      const { backgroundTask } = JSON.parse(source("src/i18n/locales/" + file));
      expect(backgroundTask, file).not.toHaveProperty("updateCheckFailed");
      expect(JSON.stringify(backgroundTask), file).not.toMatch(
        /plugin updater|dl\.|github\.com/i,
      );
    }
  });
});
