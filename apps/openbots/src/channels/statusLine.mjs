// `openbots status`'s Channels line (QA design note): read from the files alone, so it answers
// while the launcher is down too: the surface, on or paused, its Bot (or that it was deleted),
// paired, whether the gateway runs (its status.json and a live pid), and how many messages wait.
// Every surface (Slack and Telegram), each from its own files (journal.mjs `surfaceFile`).
import { channelBots } from "./boundBots.mjs";
import { hasTokens, readChannelsConfig, readChannelsJson, SURFACE_NAMES, SURFACES } from "./config.mjs";
import { HOST_FILE } from "./hostFiles.mjs";
import { surfaceFile } from "./journal.mjs";
import { ownerOf } from "./principals.mjs";

const pidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
};

/** One surface's `{ surface, connected, enabled, bot: { botId, gone } | null, paired, gateway, held }`; never throws. */
export async function channelsSummary(paths, surface = "slack") {
  try {
    const config = (await readChannelsConfig(paths)).surfaces[surface];
    const connected = hasTokens(paths, surface);
    const bot = config.botId === null ? null : { botId: config.botId, gone: !channelBots(paths).some((candidate) => candidate.botId === config.botId && (config.botIdentity === null || candidate.identity === config.botIdentity)) };
    const status = readChannelsJson(paths, [surfaceFile("status.json", surface)]);
    const up = status !== null && pidAlive(status.pid);
    const gateway = !up ? "down" : typeof status.state === "string" ? status.state : "up";
    const held = (readChannelsJson(paths, [surfaceFile(HOST_FILE, surface)])?.records ?? []).filter((record) => record?.state === "held").length;
    return { surface, connected, enabled: config.enabled === true, bot, paired: ownerOf(paths, surface) !== null, gateway, held };
  } catch (error) {
    return { surface, error: String(error?.message ?? error) };
  }
}

/** Every surface's summary, in SURFACES order (`openbots status --json` `channels`). */
export const channelsSummaries = (paths) => Promise.all(SURFACES.map((surface) => channelsSummary(paths, surface)));

/** One surface's words: "Slack on · ana · paired · gateway up · 2 messages held". */
function surfaceText(summary) {
  const name = SURFACE_NAMES[summary.surface] ?? summary.surface;
  if (summary.error) return `${name} can't be read (${summary.error})`;
  if (!summary.connected) return `${name} not connected`;
  const bot = summary.bot === null ? "no Bot chosen" : summary.bot.gone ? `${summary.bot.botId} (deleted: pick another Bot)` : summary.bot.botId;
  const parts = [`${name} ${summary.enabled ? "on" : "paused"}`, bot, summary.paired ? "paired" : "not paired", `gateway ${summary.gateway === "running" ? "up" : summary.gateway}`];
  if (summary.held > 0) parts.push(`${summary.held} ${summary.held === 1 ? "message" : "messages"} held`);
  return parts.join(" · ");
}

/** "channels: Slack on · ana · paired · gateway up · 2 messages held; Telegram not connected" (one summary or every surface's). */
export function channelsStatusText(summaries) {
  return `channels: ${(Array.isArray(summaries) ? summaries : [summaries]).map(surfaceText).join("; ")}`;
}
