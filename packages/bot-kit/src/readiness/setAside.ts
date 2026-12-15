/**
 * The server's settings a start found cut off (a full disk, a crash mid-write): kept aside as
 * `settings.json.cut-<time>`, and the server started on its defaults. A Diagnostics row says so
 * until the file is deleted: under the always-on service the start's own notice reached only the
 * log (#195). Pure over `BotsProviderInfo.setAside`.
 */
import type { BotsProviderInfo } from "../control/index.ts";
import { check, type ReadinessCheck } from "./reportTypes.ts";

export function setAsideCheck(info: BotsProviderInfo | null, formatTime: (iso: string) => string): ReadinessCheck | null {
  const aside = info?.setAside ?? [];
  if (aside.length === 0) return null;
  const last = aside.at(-1)!;
  return check({
    id: "set-aside",
    group: "server",
    title: "Server settings",
    status: "warning",
    summary: `They were cut off${last.at ? ` ${formatTime(last.at)}` : ""}, so OpenBots kept them aside and started on its defaults.`,
    hint: `Set your Bots up again, copy back anything else you need from ${aside.length === 1 ? "that file" : "those files"}, then delete ${aside.length === 1 ? "it" : "them"}: ${aside.map((entry) => entry.file).join(", ")}`,
  });
}
