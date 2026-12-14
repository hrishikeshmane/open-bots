import { describe, it } from "vite-plus/test";

import { checkDecodeCase, type DecodeCase } from "./decode.fixtures.ts";

const cases: ReadonlyArray<DecodeCase> = [
  { route: "POST /v1/bots/:bot/computer/input", run: (c) => c.computer.input("scout", { kind: "release" } as never), good: { controller: "you" }, bad: [{}, { controller: "nobody" }] },
  { route: "GET /v1/bots/:bot/computer/shots/:name", run: (c) => c.computer.shot("scout", "s1.png"), good: new Uint8Array([137, 80]), bad: [{ png: "…" }] },
  { route: "DELETE /v1/bots/:bot/computer/profile", run: (c) => c.computer.signOut("scout", { forgetSites: true }), good: { signedIn: [], forgotSites: 2 }, bad: [{ forgotSites: 2 }, { signedIn: [], forgotSites: "2" }] },
  { route: "POST …/computer/downloads/:id/save", run: (c) => c.computer.saveDownload("scout", "d1"), good: { saved: "out/report.pdf" }, bad: [{ saved: true }] },
  { route: "DELETE …/computer/downloads/:id", run: (c) => c.computer.deleteDownload("scout", "d1"), good: { ok: true }, bad: [{}] },
  { route: "GET /v1/codex-bots/folder/:bot", run: (c) => c.codexFolderCheck("scout"), good: { botId: "scout", names: ["AGENTS.md"] }, bad: [{ botId: "scout" }, { botId: "scout", names: "AGENTS.md" }] },
  { route: "GET /v1/channels/slack/manifest", run: (c) => c.channels.manifest("locked-down"), good: { profile: "locked-down", manifest: { display_information: { name: "OpenBots" } }, json: "{}", createUrl: "https://api.slack.com/apps?new_app=1" }, bad: [{ profile: "open", manifest: {}, json: "{}", createUrl: "u" }, { profile: "full", manifest: [], json: "{}", createUrl: "u" }] },
  { route: "POST /v1/channels/:surface/test", run: (c) => c.channels.test("telegram"), good: { queued: true }, bad: [{ queued: "yes" }] },
  { route: "GET /v1/owner/bring-in", run: (c) => c.owner.bringIn.get(), good: { answer: "not_now" }, bad: [{}, { answer: "maybe" }, { answer: 1 }, ["brought"], null] },
  { route: "GET /v1/owner/bring-in (none)", run: (c) => c.owner.bringIn.get(), good: { answer: null }, bad: [{ answer: "" }, { answer: true }] },
  { route: "PUT /v1/owner/bring-in", run: (c) => c.owner.bringIn.set("brought"), good: { answer: "brought" }, bad: [{ answer: "yes" }, "brought"] },
  { route: "DELETE /v1/channels/:surface", run: (c) => c.channels.disconnect("slack"), good: { revoked: "ok", wiped: ["tokens"], steps: ["Remove the app"] }, bad: [{ revoked: "maybe", wiped: [], steps: [] }, { revoked: "ok", wiped: [] }] },
];

describe("a Bot's computer, Codex's folder check, the channels' plain answers and the bring-in answer: every answer decoded", () => {
  for (const c of cases) it(c.route, () => checkDecodeCase(c));
});
