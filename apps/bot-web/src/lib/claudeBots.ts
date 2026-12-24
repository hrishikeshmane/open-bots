/**
 * claude-bots in the chat: why a Claude Bot's message must not start a turn now. The launcher's gate
 * (control/botsGate.mjs) stops such a turn whoever starts it; said here first, the words stay in the
 * composer and nothing lands in the chat.
 */
import type { RunBlocker } from "@open-bots/bot-kit/readiness";

import { launcherControlClient } from "../connection/control";

export const CLAUDE_SETTINGS_REFUSAL = "Not sent: your Bots' safety settings are missing. If this stays for a minute, choose Set up in Settings › Models and usage › Claude.";

/**
 * The refusal, or null to send. Asked only while readiness already says the Bots aren't set up, and of
 * the launcher as it is now: the page's report can be a few seconds old, and a healthy Bot is never
 * refused by it. No launcher, or no answer: the gate decides.
 */
export function claudeSendRefusal(blocker: RunBlocker | null): Promise<string | null> | null {
  const control = blocker?.checkId === "bots-instance" ? launcherControlClient() : null;
  if (control === null) return null;
  return control.botsProvider().then((now) => (now.ok && !now.value.settingsPresent ? CLAUDE_SETTINGS_REFUSAL : null));
}
