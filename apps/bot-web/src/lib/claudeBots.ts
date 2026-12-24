/**
 * claude-bots in the chat: why a Claude Bot's message must not start a turn now. The launcher's gate
 * (control/botsGate.mjs) stops such a turn whoever starts it; said here first, the words stay in the
 * composer and nothing lands in the chat.
 */
import type { RunBlocker } from "@open-bots/bot-kit/readiness";

import { launcherControlClient } from "../connection/control";

export const CLAUDE_SETTINGS_REFUSAL = "Not sent: your Bots' safety settings are missing. If this stays for a minute, choose Set up in Settings › Models and usage › Claude.";

/** How long a message waits for the launcher's answer. Past it, the message leaves and the gate decides. */
export const ASK_MS = 3_000;

/**
 * The refusal, or null to send. Asked only while readiness already says the Bots aren't set up, and of
 * the launcher as it is now: the page's report can be a few seconds old, and a healthy Bot is never
 * refused by it. Only its own word that the settings are missing refuses: no launcher, an error, an
 * answer that is late or isn't a report all send, and the gate stops the turn if it must.
 */
export function claudeSendRefusal(blocker: RunBlocker | null): Promise<string | null> | null {
  const control = blocker?.checkId === "bots-instance" ? launcherControlClient() : null;
  if (control === null) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ASK_MS);
  });
  // A report always names its config dir.
  const asked = control.botsProvider().then(
    (now) => (now.ok && now.value.configDir !== "" && !now.value.settingsPresent ? CLAUDE_SETTINGS_REFUSAL : null),
    () => null,
  );
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
}
