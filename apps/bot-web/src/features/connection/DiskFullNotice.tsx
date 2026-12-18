import { useEffect } from "react";

import { useLauncherTopic } from "../../connection/launcherEvents";
import { healthTopic } from "../../connection/launcherTopics";
import { toastManager } from "../../lib/toast";
import { useSignedOutShown } from "./signedOut";

/** What a person reads while the disk holding OpenBots' data is full, or nearly. */
export const DISK_WORDS = Object.freeze({
  full: {
    title: "Your computer's disk is full",
    description: "OpenBots can't save messages or changes until you free up some space on it. It carries on by itself once there is room.",
  },
  "almost-full": {
    title: "Your computer's disk is almost full",
    description: "Free up some space on it soon: once it is full, OpenBots can't save messages or changes.",
  },
});

/**
 * The launcher's word on the disk that holds the server's data (`/v1/health` `disk`, re-read every
 * 10 s): one toast that stays while the disk is full or nearly and goes once there is room. Without
 * it a message sent on a full disk sits at Working and nothing in the app says why. One notice at a
 * time (calm-ui §6): while the signed-out screen covers the window, connecting again is the one
 * thing to do, and the toast waits until it is gone (`openbots status` still says the disk).
 */
export function DiskFullNotice() {
  const health = useLauncherTopic(healthTopic, true);
  const signedOut = useSignedOutShown();
  const disk = health.status === "ready" && !signedOut ? (health.value.disk ?? null) : null;
  useEffect(() => {
    if (disk === null) return;
    const words = DISK_WORDS[disk];
    const id = toastManager.add({ type: disk === "full" ? "error" : "warning", title: words.title, description: words.description, timeout: 0, priority: "high", data: { hideCopyButton: true } });
    return () => toastManager.close(id);
  }, [disk]);
  return null;
}
