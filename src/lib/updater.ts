import { invoke } from "@tauri-apps/api/core";

// No install capability, remote manifest or dynamic download destination.
export const downloadsUrl = "https://onebridge.site/downloads";
export interface DesktopRelease {
  current_version: string;
  latest_version: string;
  highlights: string[];
  update_available: boolean;
  download_url: string;
}

export async function checkForUpdate() {
  const result = await invoke<DesktopRelease>("onebridge_action", {
    request: { action: "desktop_version" },
  });
  if (
    result?.download_url !== downloadsUrl ||
    typeof result.update_available !== "boolean"
  )
    throw new Error("invalid_version");
  return result;
}
