// `openbots status`'s Channels line (QA design note), from the files alone.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { readChannelsConfig, writeChannelsConfig } from "../src/channels/config.mjs";
import { writeOwner } from "../src/channels/principals.mjs";
import { channelsStatusText, channelsSummaries, channelsSummary } from "../src/channels/statusLine.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

function machine() {
  const root = fs.realpathSync(scratchDir("openbots-channels-status-"));
  const state = path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  return controlPaths(layout, { home: root });
}

describe("openbots status: the Channels line", () => {
  it("says not connected, then on/paused, the Bot (or that it was deleted), paired, the gateway and what is held", async () => {
    const paths = machine();
    assert.equal(channelsStatusText(await channelsSummary(paths)), "channels: Slack not connected");
    const channels = paths.channelsDir;
    fs.mkdirSync(path.join(channels, "secrets"), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(channels, "secrets", "slack.json"), "{}", { mode: 0o600 });
    const config = await readChannelsConfig(paths);
    config.surfaces.slack = { ...config.surfaces.slack, enabled: true, botId: "bo", botIdentity: "x" };
    writeChannelsConfig(paths, config);
    writeOwner(paths, "slack", { surface: "slack", kind: "owner", teamId: "T1", userId: "U1", convId: "D1", pairedAt: new Date().toISOString() });
    fs.writeFileSync(path.join(channels, "status.json"), JSON.stringify({ state: "running", pid: process.pid }), { mode: 0o600 });
    fs.writeFileSync(path.join(channels, "host.json"), JSON.stringify({ records: [{ state: "held" }, { state: "held" }, { state: "replied" }] }), { mode: 0o600 });
    const summary = await channelsSummary(paths);
    assert.deepEqual(summary, { surface: "slack", connected: true, enabled: true, bot: { botId: "bo", gone: true }, paired: true, gateway: "running", held: 2 });
    assert.equal(channelsStatusText(summary), "channels: Slack on · bo (deleted: pick another Bot) · paired · gateway up · 2 messages held");
    // A status.json whose gateway is gone: down, whatever it last said.
    fs.writeFileSync(path.join(channels, "status.json"), JSON.stringify({ state: "running", pid: 2 ** 22 + 12345 }), { mode: 0o600 });
    assert.equal((await channelsSummary(paths)).gateway, "down");
    assert.equal(channelsStatusText({ ...summary, enabled: false, bot: null, paired: false, gateway: "down", held: 0 }), "channels: Slack paused · no Bot chosen · not paired · gateway down");
  });

  it("lists both surfaces, each from its own files (M2)", async () => {
    const paths = machine();
    assert.equal(channelsStatusText(await channelsSummaries(paths)), "channels: Slack not connected; Telegram not connected");
    const channels = paths.channelsDir;
    fs.mkdirSync(path.join(channels, "secrets"), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(channels, "secrets", "telegram.json"), "{}", { mode: 0o600 });
    const config = await readChannelsConfig(paths);
    config.surfaces.telegram = { ...config.surfaces.telegram, enabled: true, botId: null };
    writeChannelsConfig(paths, config);
    fs.writeFileSync(path.join(channels, "status-telegram.json"), JSON.stringify({ state: "running", pid: process.pid }), { mode: 0o600 });
    fs.writeFileSync(path.join(channels, "host-telegram.json"), JSON.stringify({ records: [{ state: "held" }] }), { mode: 0o600 });
    const summaries = await channelsSummaries(paths);
    assert.deepEqual(summaries.map((summary) => summary.surface), ["slack", "telegram"]);
    assert.equal(channelsStatusText(summaries), "channels: Slack not connected; Telegram on · no Bot chosen · not paired · gateway up · 1 message held");
  });
});
