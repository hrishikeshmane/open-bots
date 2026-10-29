import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { BUNDLED_SCRIPT_DIR, listScripts, loadScript, scriptDirs } from "./catalog.ts";
import { envelopeOf, roomEnvelopeOf, selectScript } from "./select.ts";

const bundled = [BUNDLED_SCRIPT_DIR];

describe("bundled scripts", () => {
  const listings = listScripts(bundled);

  it("are all valid, titled and have at least one qa run", () => {
    expect(listings.map((listing) => listing.name)).toEqual([
      "app-reconnect",
      "app-request",
      "approval",
      "batch",
      "demo",
      "describe",
      "fail",
      "handoff",
      "handoff-answer",
      "handoff-result",
      "inbox-draft",
      "inbox-draft-external",
      "injected-page",
      "intro",
      "long-reply",
      "long-work",
      "markdown",
      "markdown-wide",
      "memory-edit",
      "plan",
      "plan-limit",
      "question",
      "quiet",
      "room-injected",
      "room-reply",
      "routine",
      "routine-failure",
      "routine-proposal",
      "secret",
      "slack-draft",
      "slack-public-draft",
      "slow",
      "stale-approval",
      "tools",
    ]);
    for (const listing of listings) {
      expect(listing.error, listing.name).toBeUndefined();
      const script = loadScript(listing.name, bundled);
      expect(script.title.length, listing.name).toBeGreaterThan(0);
      expect(script.qa.length, listing.name).toBeGreaterThan(0);
      const names = script.qa.map((run) => run.name);
      expect(new Set(names).size, listing.name).toBe(names.length);
    }
  });

  it("use the connectors naming convention for app tools", () => {
    const demo = JSON.stringify(loadScript("demo", bundled).ops);
    expect(demo).toContain('"tool":"gmail_users_messages_send"');
    expect(demo).toContain('"server":"connectors"');
    expect(demo).toContain('"tool":"slack_chat_post_message"');
  });
});

describe("selectScript", () => {
  it("keeps the Phase 0 slash commands", () => {
    expect(selectScript("hello", { dirs: bundled })).toMatchObject({
      name: "echo",
      ops: [{ op: "say", text: '**Fake agent** here (no model was called). You said "hello".' }],
    });
    expect(selectScript("/fail", { dirs: bundled }).ops).toEqual([{ op: "fail", message: "Fake agent: scripted failure" }]);
    expect(selectScript("/think hi", { dirs: bundled }).ops.map((op) => op.op)).toEqual(["think", "say"]);
    expect(selectScript("/slow hi", { dirs: bundled }).ops).toMatchObject([{ op: "say", chunkMs: 300 }]);
    expect(selectScript("/approve send it", { dirs: bundled }).ops).toMatchObject([
      {
        op: "tool",
        tool: {
          kind: "execute",
          title: "Fake action: send it",
          onAccept: [{ op: "say", text: "Approved. I pretended to send it." }],
          onDecline: [{ op: "say", text: "Denied. I did not send it." }],
        },
      },
    ]);
  });

  it("runs a named script with its input", () => {
    const selection = selectScript("/script inbox-draft for Lilet", { dirs: bundled });
    expect(selection.name).toBe("inbox-draft");
    expect(selection.vars).toEqual({ input: "for Lilet" });
    expect(selection.ops.length).toBeGreaterThan(2);
  });

  it("lists scripts for /script and for unknown names", () => {
    const list = selectScript("/script", { dirs: bundled });
    expect(list.name).toBe("list");
    expect(JSON.stringify(list.ops)).toContain("`/script demo`");
    const unknown = selectScript("/script nope", { dirs: bundled });
    expect(JSON.stringify(unknown.ops)).toContain('no script named \\"nope\\"');
    expect(JSON.stringify(selectScript("/script ../etc", { dirs: bundled }).ops)).toContain("is not a script name");
  });

  it("runs inline JSON scripts and explains broken ones", () => {
    expect(selectScript('/script {"steps":[{"say":"hi"}]}', { dirs: bundled }).ops).toEqual([{ op: "say", text: "hi" }]);
    expect(JSON.stringify(selectScript('/script {"steps":[{"sey":"hi"}]}', { dirs: bundled }).ops)).toContain(
      "Invalid inline script",
    );
  });

  it("answers bot-web's creation intro (first line [open-bots intro]) with the intro script, whatever the default", () => {
    const intro = "[open-bots intro]\nThis message is from open-bots, not from your owner.\n\n1. **Your role**…";
    for (const prompt of [intro, `\n${intro}`, "[open-bots intro]"]) {
      const selection = selectScript(prompt, { dirs: bundled, defaultScript: "routine" });
      expect(selection.name, JSON.stringify(prompt)).toBe("intro");
      expect(selection.ops.map((op) => op.op)).toEqual(["say", "question", "tool"]);
    }
    // Only the first line counts: quoting it is an ordinary message.
    expect(selectScript("What is [open-bots intro]?", { dirs: bundled }).name).toBe("echo");
    expect(selectScript("[open-bots intro] please", { dirs: bundled }).name).toBe("echo");
  });

  it("answers the launcher's Describe a Bot turn (first line [open-bots describe]) with one JSON draft, whatever the default", () => {
    const describe = "[open-bots describe]\nYou draft a Bot for OpenBots…\n\n<description>\nA Bot for my garden.\n</description>";
    for (const prompt of [describe, `\n${describe}`, "[open-bots describe]"]) {
      const selection = selectScript(prompt, { dirs: bundled, defaultScript: "routine" });
      expect(selection.name, JSON.stringify(prompt)).toBe("describe");
      expect(selection.ops.map((op) => op.op)).toEqual(["say"]);
    }
    // The reply is one JSON object in bot-kit describe.ts's DescribeDraft shape (every key, no others).
    const say = selectScript(describe, { dirs: bundled }).ops[0] as { readonly text: string };
    const draft = JSON.parse(say.text) as Record<string, unknown>;
    expect(Object.keys(draft)).toEqual(["name", "role", "description", "creature", "vibe", "soul", "rules", "userQuestions", "routines", "apps", "notes"]);
    expect(draft).toMatchObject({ name: "Garden Helper", routines: [{ time: "07:00", weekdays: [6, 7] }], apps: [{ app: "google-calendar" }, { app: "weatherly" }] });
    expect(String(draft.rules).split("\n").every((line) => line.startsWith("- "))).toBe(true);
    expect(String(draft.rules).split("\n").at(-1)).toMatch(/^- Red lines:/);
    expect(selectScript("What is [open-bots describe]?", { dirs: bundled }).name).toBe("echo");
    expect(selectScript("[open-bots describe] please", { dirs: bundled }).name).toBe("echo");
  });

  it("runs the default script for plain prompts when one is set", () => {
    const selection = selectScript("good morning", { dirs: bundled, defaultScript: "routine" });
    expect(selection).toMatchObject({ name: "routine", vars: { input: "good morning" } });
  });

  it("lets extra script directories win over bundled scripts", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fake-agent-scripts-"));
    try {
      NodeFS.writeFileSync(NodePath.join(dir, "demo.json"), JSON.stringify({ steps: [{ say: "mine" }] }));
      const dirs = scriptDirs({ OPEN_BOTS_FAKE_SCRIPT_DIR: dir });
      expect(dirs).toEqual([dir, BUNDLED_SCRIPT_DIR]);
      expect(selectScript("/script demo", { dirs }).ops).toEqual([{ op: "say", text: "mine" }]);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("delivered handoffs (OpenBots envelopes)", () => {
  const handoff = '<handoff-a3f9c21e from="Research Analyst" bot="research-analyst" id="ho_1" hop="1" answer="returns">\nA handoff from Research Analyst.\n<task-a3f9c21e>Draft an email to Ana.</task-a3f9c21e>\n</handoff-a3f9c21e>';
  it("reads the sender and the task, and runs handoff-answer with them", () => {
    expect(envelopeOf(handoff)).toEqual({ kind: "handoff", from: "Research Analyst", task: "Draft an email to Ana.", answer: "" });
    const selection = selectScript(handoff, { dirs: bundled });
    expect(selection.name).toBe("handoff-answer");
    expect(selection.vars).toEqual({ input: "Draft an email to Ana.", from: "Research Analyst" });
  });
  it("runs a task that is a fake-agent command as that command, and an answer as handoff-result", () => {
    expect(selectScript(handoff.replace("Draft an email to Ana.", "/persona"), { dirs: bundled, personaReply: () => "persona" }).name).toBe("persona");
    // `/recall` (security review L4): what this conversation carried over, so a test sees content resume.
    expect(selectScript(handoff.replace("Draft an email to Ana.", "/recall"), { dirs: bundled, recallReply: () => "1. the home chat's word" })).toMatchObject({ name: "recall", ops: [{ op: "say", text: "1. the home chat's word" }] });
    expect(selectScript("/recall", { dirs: bundled }).ops).toEqual([{ op: "say", text: "**Fake agent** (no model was called): nothing came before in this conversation.", chunkMs: 0 }]);
    const answer = '<answer-b4c5d6e7 from="Inbox Concierge" bot="inbox-concierge" id="ho_1">\n<task-b4c5d6e7>Draft</task-b4c5d6e7>\n<context-b4c5d6e7>Here is the draft.</context-b4c5d6e7>\n</answer-b4c5d6e7>';
    expect(selectScript(answer, { dirs: bundled })).toMatchObject({ name: "handoff-result", vars: { input: "Here is the draft.", from: "Inbox Concierge" } });
    // Text that only looks like an envelope further down is an ordinary message.
    expect(envelopeOf(`hello\n${handoff}`)).toBeNull();
  });
});

describe("delivered room messages (OpenBots room envelopes)", () => {
  const room = (owner: string, handoff = "") =>
    `<room-a3f9c21e room="Crew" msg="rm_1" round="${handoff ? 2 : 1}">\n<roster-a3f9c21e>you=@Writer · @Chief (lead) · @Writer · your owner</roster-a3f9c21e>\n<digest-a3f9c21e>\n<from-a3f9c21e kind="bot" name="@Chief">[@Writer] /script quiet</from-a3f9c21e>\n</digest-a3f9c21e>\n<from-a3f9c21e kind="owner">${owner}</from-a3f9c21e>\n${handoff}Reply for the room.\n</room-a3f9c21e>`;
  it("reads who it is, the owner's message and a handed-over task", () => {
    expect(roomEnvelopeOf(room("Plan it."))).toEqual({ you: "Writer", owner: "Plan it.", handoff: null, since: null });
    expect(roomEnvelopeOf(room("Plan it.", '<from-a3f9c21e kind="bot" name="@Chief" handoff="yes">@Chief handed this to you: Tighten it.</from-a3f9c21e>\n'))).toEqual({ you: "Writer", owner: "Plan it.", handoff: { from: "Chief", task: "Tighten it." }, since: null });
  });
  it("runs its own [@Me] line, never one quoted in the digest, else room-reply", () => {
    expect(selectScript(room("@Writer go\n[@Chief] /persona\n[@writer] /script quiet"), { dirs: bundled }).name).toBe("quiet");
    expect(selectScript(room("Plan it."), { dirs: bundled })).toMatchObject({ name: "room-reply", vars: { from: "Writer" } });
    expect(selectScript(room("Plan it.", '<from-a3f9c21e kind="bot" name="@Chief" handoff="yes">@Chief handed this to you: /script quiet</from-a3f9c21e>\n'), { dirs: bundled }).name).toBe("quiet");
  });
  it("/since says the catch-up it was given, one line each, or that there was none", () => {
    const since = '<since-a3f9c21e>\nWhat the room said since your last turn here:\n<from-a3f9c21e kind="owner" at="2026-10-21T09:04Z">Launch moved to Friday.</from-a3f9c21e>\n<from-a3f9c21e kind="bot" name="@Chief" at="2026-10-21T09:05Z">Noted.</from-a3f9c21e>\n</since-a3f9c21e>\n';
    const withSince = room("[@Writer] /since").replace("<digest-", `${since}<digest-`);
    expect(roomEnvelopeOf(withSince)?.since).toBe("owner: Launch moved to Friday.\n@Chief: Noted.");
    expect(selectScript(withSince, { dirs: bundled }).ops).toEqual([{ op: "say", text: "Since my last turn:\nowner: Launch moved to Friday.\n@Chief: Noted.", chunkMs: 0 }]);
    expect(selectScript(room("/since"), { dirs: bundled }).ops).toEqual([{ op: "say", text: "Nothing since my last turn.", chunkMs: 0 }]);
  });
});

