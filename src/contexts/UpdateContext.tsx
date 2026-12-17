import { useSyncExternalStore } from "react";
import { checkForUpdate, type DesktopRelease } from "@/lib/updater";

// Both settings surfaces share the most recent manual check. Merely rendering
// either surface (including the sidebar) never starts a network request.
const listeners = new Set<() => void>();
let snapshot: { release?: DesktopRelease; isChecking: boolean } = {
  isChecking: false,
};
let pending: Promise<boolean> | undefined;
const getSnapshot = () => snapshot;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function publish(next: typeof snapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function checkUpdate() {
  if (pending) return pending;
  publish({ isChecking: true });
  pending = checkForUpdate()
    .then((release) => {
      publish({ release, isChecking: false });
      return release.update_available;
    })
    .finally(() => {
      pending = undefined;
      if (snapshot.isChecking) publish({ isChecking: false });
    });
  return pending;
}

export function useUpdate() {
  const { release, isChecking } = useSyncExternalStore(subscribe, getSnapshot);
  return {
    release,
    hasUpdate: !!release?.update_available,
    isChecking,
    checkUpdate,
  };
}
