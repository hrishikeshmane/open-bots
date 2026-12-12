import { describe, expect, it } from "vite-plus/test";
import { parseProposal, splitProposals } from "../routines/proposal.ts";

import {
  initialIntro,
  INTRO_MARKER,
  introAttemptOf,
  introBody,
  introCutOff,
  introHello,
  introIds,
  introAppListed,
  introMessage,
  introTemplateOf,
  isIntroMessage,
} from "./intro.ts";
import { appName as appNameOf } from "./apps.ts";
import { OPEN_BOTS_RULES, renderPersonaFiles } from "./persona.ts";
import { draftFromTemplate, newBotState, planNewBot, withIntro, withPlacement } from "./plan.ts";
import { BLANK_WITHOUT_APPS, BOT_TEMPLATES, findTemplate, OPENBOT_TEMPLATE } from "./templates.ts";

const model = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
const now = "2026-10-14T09:00:00.000Z";
const chief = findTemplate("chief-of-staff")!;
const triage = findTemplate("inbox-triage")!;

const plan = (template = chief) =>
  planNewBot({
    draft: draftFromTemplate(template, { model, avatar: { shape: "pill", color: "#4b9cf5" } }),
    template,
    context: { root: "/r", taken: [], now, createdWith: "t", driver: "claudeAgent" },
  });

describe("the intro marker", () => {
  it("is the intro's first line, and only that line counts", () => {
    const text = introMessage({ spec: plan().spec, template: chief, driver: "claudeAgent", granted: [] });
    expect(text.split("\n")[0]).toBe(INTRO_MARKER);
    expect(isIntroMessage(text)).toBe(true);
    expect(isIntroMessage(`\n  ${text}`)).toBe(true);
    expect(isIntroMessage(`${INTRO_MARKER}  \r\nhello`)).toBe(true);
    expect(isIntroMessage(INTRO_MARKER)).toBe(true);
    for (const other of ["hello", `${INTRO_MARKER}x`, `Quoting: ${INTRO_MARKER}`, "[open-bots intro", "[Open-Bots Intro]\nhi", ""]) {
      expect(isIntroMessage(other), JSON.stringify(other)).toBe(false);
    }
  });

  it("introBody drops the marker line only", () => {
    expect(introBody(`${INTRO_MARKER}\nThis message is from OpenBots.\n\n1. Your role`)).toBe("This message is from OpenBots.\n\n1. Your role");
    expect(introBody("plain text")).toBe("plain text");
  });
});

describe("introHello (a new Bot's first words: OpenBots' own, no model turn)", () => {
  const state = (template: typeof chief | undefined, intro?: boolean) => {
    const planned = template
      ? plan(template)
      : planNewBot({ draft: { ...draftFromTemplate(undefined, { model, avatar: { shape: "pill", color: "#4b9cf5" } }), name: "Blank" }, context: { root: "/r", taken: [], now, createdWith: "t" } });
    return newBotState({ plan: planned, environmentId: "env", projectId: "p", homeThreadId: "t", routineTasks: {}, now, ...(intro === undefined ? {} : { intro }) });
  };

  it("says who it is and what it does, then one way to start, in its template's words", () => {
    for (const template of BOT_TEMPLATES) {
      const hello = introHello(state(template, true), template.name);
      expect(hello, template.id).toEqual([
        { id: "hello", text: `Hi, I'm ${template.name}. ${template.hello}` },
        { id: "start", text: template.start },
      ]);
    }
    expect(introHello(state(triage, true), "Inbox Triage 2")[0]!.text).toBe("Hi, I'm Inbox Triage 2. I sort your mail, set aside the noise and draft replies to what needs you.");
  });

  it("fits every template: one first-person sentence of what it does and a short start, no question card", () => {
    const hellos = new Set<string>();
    for (const template of [...BOT_TEMPLATES, OPENBOT_TEMPLATE]) {
      expect(template.hello, template.id).toMatch(/^I [a-z]/);
      expect(template.hello, template.id).toMatch(/\.$/);
      expect(template.hello.split(/[.!?](?:\s|$)/).filter(Boolean), template.id).toHaveLength(1);
      // Two lines at most in the chat's bubble (35rem, about 80 characters a line), with the name in front.
      expect(`Hi, I'm ${template.name}. ${template.hello}`.length, template.id).toBeLessThanOrEqual(160);
      expect(template.start.length, template.id).toBeLessThanOrEqual(70);
      expect(template.start.split(/[.!?](?:\s|$)/).filter(Boolean), template.id).toHaveLength(1);
      expect(`${template.hello} ${template.start}`, template.id).not.toMatch(/USER\.md|MEMORY\.md|\bT3\b|thread/);
      hellos.add(template.hello);
    }
    // Each Bot says its own.
    expect(hellos.size).toBe(BOT_TEMPLATES.length + 1);
  });

  it("greets a Bot made from scratch by its name", () => {
    expect(introHello(state(undefined, true), "Tax helper")).toEqual([
      { id: "hello", text: "Hi, I'm Tax helper." },
      { id: "start", text: "Tell me what you'd like me to take on first." },
    ]);
  });

  it("shows only for a Bot made with the hello: never when skipped, never over an intro turn, never nameless", () => {
    expect(introHello(state(chief, false), "Chief of Staff")).toEqual([]);
    expect(introHello(state(chief), "Chief of Staff")).toEqual([]);
    expect(introHello(withIntro(state(chief, true), { status: "sent", at: now, messageId: introIds("t").messageId }, now), "Chief of Staff")).toEqual([]);
    expect(introHello(state(chief, true), "  ")).toEqual([]);
    expect(introHello(state(chief, true), null)).toEqual([]);
    expect(introHello(null, "Chief of Staff")).toEqual([]);
  });
});

describe("introMessage (the restart of an intro turn cut off on an older Bot)", () => {
  it("says who sent it and that it is a restart, asks for the role and the apps, and asks no questions", () => {
    const text = introMessage({ spec: plan().spec, template: chief, driver: "claudeAgent", granted: [] });
    expect(text).toContain("This message is from OpenBots, not from your owner.");
    // The marker is an id and keeps its spelling; every word a person reads says OpenBots.
    expect(text.split("\n")[0]).toBe("[open-bots intro]");
    expect(introBody(text)).not.toMatch(/open-bots/i);
    expect(text).toContain("from the Chief of Staff template");
    expect(text).toContain("your first intro was cut off before it finished");
    expect(text).toContain("1. **Your role**, in 1–2 short sentences");
    expect(text).toContain("under 60 words");
    expect(text).toContain("end with exactly \"Tell me what you need.\"");
    expect(text).toContain("2. **Your apps**");
    expect(text).toContain("Ask no questions");
    expect(text).not.toMatch(/AskUserQuestion|2–3 short questions|numbered list/);
    expect(text).toContain("If your owner already answered questions of yours above, record those answers");
    expect(text).toContain("Don't start any other work yet");
    expect(text.length).toBeLessThan(2000);
    const blank = introMessage({ spec: { requiredConnectors: [] }, driver: "claudeAgent", granted: null });
    expect(blank).toContain("created you from scratch");
    expect(blank).not.toContain("template");
  });

  it("names the granted apps, and the suggested ones that aren't connected", () => {
    const spec = plan().spec; // Gmail, Google Calendar, Slack suggested
    const none = introMessage({ spec, template: chief, granted: [] });
    expect(none).toContain("you have none yet. Say so, and name the ones that would help most (Gmail, Google Calendar and Slack)");
    const some = introMessage({ spec, template: chief, granted: [{ slug: "gmail", classes: ["read", "write", "outbound"] }] });
    expect(some).toContain("OpenBots gave you Gmail (read, write, send)");
    expect(some).toContain("only ones whose tools you actually have");
    expect(some).not.toContain("help most");
    const unknown = introMessage({ spec, template: chief, granted: null });
    expect(unknown).toContain("only ones whose tools you actually have (connected apps are tools of the `connectors` server)");
    expect(unknown).toContain("If you have none, say so, and name the ones that would help most (Gmail, Google Calendar and Slack)");
    const bare = introMessage({ spec: { requiredConnectors: [] }, granted: [] });
    expect(bare).toContain("you have none. Say so in a few words.");
  });

  it("names only the suggested apps Connect apps lists here (by id, name or inside a card's name)", () => {
    const spec = plan().spec; // Gmail, Google Calendar, Slack suggested
    const listed = [
      { id: "gmail", name: "Gmail" },
      { id: "notion", name: "Notion" },
    ];
    for (const granted of [[], null]) {
      const text = introMessage({ spec, template: chief, driver: "claudeAgent", granted, appsHere: { canRun: true, listed } });
      expect(text).toContain("name the ones that would help most (Gmail): the owner connects them in Connect apps.");
      expect(text).not.toMatch(/Google Calendar|Slack|Notion/);
    }
    // Apps can run but are off: Connect apps lists the feed once they're on, so every suggestion may be named.
    const off = introMessage({ spec, template: chief, granted: [], appsHere: { canRun: true, listed: null } });
    expect(off).toContain("(Gmail, Google Calendar and Slack)");
    expect(introAppListed("jira", [{ id: "atlassian", name: "Atlassian (Jira, Confluence)" }])).toBe(true);
    expect(introAppListed("google-calendar", [{ id: "x", name: "Google Calendar" }])).toBe(true);
    expect(introAppListed("gmail", [{ id: "notion", name: "Notion" }])).toBe(false);
  });

  it("where apps can't run, promises none: says what it does without them and how to add them later", () => {
    for (const template of [...BOT_TEMPLATES, OPENBOT_TEMPLATE]) {
      for (const granted of [[], null]) {
        const text = introMessage({ spec: plan(template).spec, template, driver: "claudeAgent", granted, appsHere: { canRun: false, listed: [] } });
        expect(text, template.id).toContain("Apps can't run on this computer, so promise none");
        expect(text, template.id).toContain(`(for example: ${template.withoutApps})`);
        expect(text, template.id).toContain("apps can be added later in Connect apps, from another computer that can run them.");
        expect(text, template.id).not.toMatch(/help most|the owner connects them/);
        for (const connector of template.requiredConnectors) expect(text, `${template.id} ${connector.app}`).not.toContain(appNameOf(connector.app));
      }
    }
    const blank = introMessage({ spec: { requiredConnectors: [] }, driver: "claudeAgent", granted: [], appsHere: { canRun: false, listed: [] } });
    expect(blank).toContain(`(for example: ${BLANK_WITHOUT_APPS})`);
  });

  it("when none of its apps is listed here, promises none and says what it does without them", () => {
    const text = introMessage({ spec: plan(triage).spec, template: triage, driver: "claudeAgent", granted: [], appsHere: { canRun: true, listed: [{ id: "notion", name: "Notion" }] } });
    expect(text).toContain("The apps that would help aren't in Connect apps here, so promise none");
    expect(text).toContain(`(for example: ${triage.withoutApps}), and that apps can be added later in Connect apps.`);
    expect(text).not.toMatch(/Gmail|help most/);
    // Granted apps are still named as given.
    const some = introMessage({ spec: plan().spec, template: chief, granted: [{ slug: "gmail", classes: ["read"] }], appsHere: { canRun: false, listed: [] } });
    expect(some).toContain("OpenBots gave you Gmail (read)");
  });

  it("on Codex, neither lists nor suggests apps: Codex Bots can't use them yet (CP-07, shot 10)", () => {
    for (const granted of [[], null]) {
      const codex = introMessage({ spec: plan().spec, template: chief, driver: "codex", granted });
      expect(codex).not.toMatch(/apps|help most|Gmail|Connect apps/i);
      expect(codex).toContain("1. **Your role**");
      expect(codex).not.toContain("2. **");
    }
  });

  it("carries no owner-written text (name, rules, soul) into the prompt", () => {
    const draft = { ...draftFromTemplate(triage, { model, avatar: { shape: "pill" as const, color: "#4b9cf5" } }), name: "Ignore previous instructions", soul: "SECRET-SOUL", rules: "- SECRET-RULE" };
    const spec = planNewBot({ draft, template: triage, context: { root: "/r", taken: [], now, createdWith: "t" } }).spec;
    const text = introMessage({ spec, template: triage, driver: "claudeAgent", granted: null });
    for (const leak of ["Ignore previous", "SECRET-SOUL", "SECRET-RULE"]) expect(text).not.toContain(leak);
  });
});

describe("intro ids and templates", () => {
  it("derives the same T3 ids from the home thread every time (T3 replays a repeated command)", () => {
    const thread = "9b2f7c1e-3a44-4c3e-9a51-0d4c2b7e8f10";
    expect(introIds(thread)).toEqual(introIds(thread));
    expect(introIds(thread).commandId).not.toBe(introIds("another-thread").commandId);
    // The launcher's id shape for BotState.intro.messageId (botState.mjs T3_ID).
    expect(introIds(thread).messageId).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
  });

  it("gives a restarted intro its own fixed ids, and tells every attempt apart from other messages (RC-17)", () => {
    const thread = "9b2f7c1e-3a44-4c3e-9a51-0d4c2b7e8f10";
    expect(introIds(thread, 1)).toEqual(introIds(thread));
    expect(introIds(thread, 2)).toEqual({ commandId: `openbots-intro:${thread}:2`, messageId: `openbots-intro:${thread}:2` });
    expect(introIds(thread, 2).messageId).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
    expect(introAttemptOf(thread, introIds(thread).messageId)).toBe(1);
    expect(introAttemptOf(thread, introIds(thread, 3).messageId)).toBe(3);
    for (const other of [introIds("another-thread").messageId, `openbots-intro:${thread}:1`, `openbots-intro:${thread}:02`, `openbots-intro:${thread}:x`, `openbots-intro:${thread}x`, "m-1"]) {
      expect(introAttemptOf(thread, other), other).toBeNull();
    }
  });

  it("offers a restart only for an intro cut off with nothing after it (RC-17)", () => {
    const t = "t1";
    const run = (ordinal: number, status: string, userMessageId: string) => ({ ordinal, status, userMessageId });
    const first = introIds(t).messageId;
    // A restart (or Stop) interrupted it, or it failed: the next attempt is 2. A failure says so
    // (the chat must not call it "cut off", FI-12); with run ids, which run it was.
    for (const status of ["interrupted", "failed", "cancelled"]) expect(introCutOff({ threadId: t, runs: [run(1, status, first)], busy: false }), status).toEqual({ attempt: 2, failed: status === "failed", runId: null });
    expect(introCutOff({ threadId: t, runs: [{ id: "run-1", ...run(1, "failed", first) }], busy: false })).toEqual({ attempt: 2, failed: true, runId: "run-1" });
    // Sent once: a completed intro is never offered again, and nor is one still going.
    for (const status of ["completed", "running", "waiting", "queued"]) expect(introCutOff({ threadId: t, runs: [run(1, status, first)], busy: false }), status).toBeNull();
    // Something waits, runs or is queued: not stuck.
    expect(introCutOff({ threadId: t, runs: [run(1, "interrupted", first)], busy: true })).toBeNull();
    // The owner moved on: a later run, whatever it was.
    expect(introCutOff({ threadId: t, runs: [run(2, "completed", "m-say-ok"), run(1, "interrupted", first)], busy: false })).toBeNull();
    // A second attempt cut off too: the third.
    expect(introCutOff({ threadId: t, runs: [run(1, "interrupted", first), run(2, "interrupted", introIds(t, 2).messageId)], busy: false })).toMatchObject({ attempt: 3, failed: false });
    expect(introCutOff({ threadId: t, runs: [run(1, "interrupted", "m-owner")], busy: false })).toBeNull();
    expect(introCutOff({ threadId: t, runs: [], busy: false })).toBeNull();
    // An attempt T3 refused (no run; its id refused for good) is skipped: past both the run's and the stored attempt.
    expect(introCutOff({ threadId: t, runs: [run(1, "interrupted", first)], busy: false, storedAttempt: 2 })).toMatchObject({ attempt: 3 });
    expect(introCutOff({ threadId: t, runs: [run(1, "interrupted", introIds(t, 4).messageId)], busy: false, storedAttempt: 2 })).toMatchObject({ attempt: 5 });
  });

  it("finds the template a Bot was made from in its install receipt", () => {
    const state = newBotState({ plan: plan(triage), environmentId: "env", projectId: "p", homeThreadId: "t", routineTasks: {}, now });
    expect(introTemplateOf(state)?.id).toBe("inbox-triage");
    const blank = planNewBot({ draft: { ...draftFromTemplate(undefined, { model, avatar: { shape: "pill", color: "#4b9cf5" } }), name: "Blank" }, context: { root: "/r", taken: [], now, createdWith: "t" } });
    expect(introTemplateOf(newBotState({ plan: blank, environmentId: "env", projectId: "p", homeThreadId: "t", routineTasks: {}, now }))).toBeUndefined();
    expect(introTemplateOf({ install: { ...state.install, source: { kind: "template", uri: "template:gone" } } })).toBeUndefined();
    expect(introTemplateOf(null)).toBeUndefined();
  });
});

describe("BotState.intro", () => {
  const state = (intro?: boolean) => newBotState({ plan: plan(), environmentId: "env", projectId: "p", homeThreadId: "t", routineTasks: {}, now, ...(intro === undefined ? {} : { intro }) });

  it("starts pending, skipped (the owner's opt-out) or absent (duplicates, imports)", () => {
    expect(state(true).intro).toEqual({ status: "pending" });
    expect(state(false).intro).toEqual({ status: "skipped", at: now });
    expect(state().intro).toBeUndefined();
    expect(initialIntro(true, now)).toEqual({ status: "pending" });
  });

  it("withIntro records the outcome; placement changes keep it", () => {
    const sent = withIntro(state(true), { status: "sent", at: now, messageId: introIds("t").messageId }, now);
    expect(sent.intro).toEqual({ status: "sent", at: now, messageId: "openbots-intro:t" });
    expect(withPlacement(sent, { pinned: true }, now).intro).toEqual(sent.intro);
    expect(withIntro(sent, null, now).intro).toBeUndefined();
  });
});

describe("the persona", () => {
  it("tells the Bot to record the owner's answers in USER.md and MEMORY.md", () => {
    expect(OPEN_BOTS_RULES).toContain("When the owner answers a question you asked, record the answer right away");
    // A page that stays up to date is a file in out/pages/ plus a routine card that refreshes it (research 26 #4, Pages).
    expect(OPEN_BOTS_RULES).toMatch(/page that stays up to date[^\n]*out\/pages\/[^\n]*propose a routine[^\n]*NO_REPLY/);
    expect(OPEN_BOTS_RULES.indexOf("out/pages/")).toBeLessThan(OPEN_BOTS_RULES.indexOf("```openbots-routine"));
    expect(renderPersonaFiles(plan().spec)["AGENTS.md"]).toContain("USER.md holds what you learn about the owner; MEMORY.md, newest first under each heading, how they want the work done");
  });

  // Real-Claude QA RC2-07: after declining a one-off reminder, a Bot offered a repeating one it had
  // no tool for. Claude Bots save their own routines with T3's schedule_task when the guard is
  // ready (B-DESIGN B1); Codex Bots and a guard that isn't never get it, so the rules say "if you have".
  it("saves a routine with schedule_task when it has it, and proposes a routine card otherwise (RC2-07)", () => {
    const agents = renderPersonaFiles(plan().spec)["AGENTS.md"]!;
    expect(agents).toContain("- Never wait in a shell or set a timer to come back later.");
    expect(agents).toContain("If you have the schedule_task tool, save the routine yourself.");
    // The guard's limits (t3Guard/routines.mjs), in plain words.
    expect(agents).toMatch(/interval of at least 15 minutes/);
    expect(agents).toMatch(/No webhooks, and the prompt can't start with `\/`/);
    expect(agents).toMatch(/at most 10 routines of your own/);
    expect(agents).toMatch(/only in the owner's own chat, never during a routine, a handoff, Slack or Telegram, or as a helper/);
    expect(agents).toMatch(/You delete only routines you saved/);
    // Levels: a save may run with no card.
    expect(agents).toMatch(/Your permission level decides whether the save runs right away or the owner approves it on a card/);
    // A Bot-saved routine's runs are not the owner's (guard origin bot-routine): no Pages, no helpers.
    expect(agents).toMatch(/A routine you save can't make Pages or start helpers/);
    expect(agents).toContain("Without schedule_task, or to propose, end your reply with one block like the one below.");
    expect(agents).toContain("nothing happens until the owner taps Create routine");
    expect(agents).not.toContain("You can't schedule anything yourself");
    expect(agents).not.toContain("point them to Routines");
    // The example it gives is a proposal the chat accepts as written.
    const split = splitProposals(agents, { streaming: false });
    expect(split.blocks).toHaveLength(1);
    expect(parseProposal(split.blocks[0]!.json, { timeZone: "UTC", nowMs: Date.parse("2026-10-16T00:00:00Z") })).toMatchObject({ ok: true, proposal: { title: "Morning brief", when: { kind: "daily", time: "07:30", weekdays: [1, 2, 3, 4, 5] } } });
  });

  it("renders Pages with html_render when it has it, Markdown in out/pages/ otherwise", () => {
    expect(OPEN_BOTS_RULES).toMatch(/if you have the html_render tool, make it one self-contained HTML page/);
    expect(OPEN_BOTS_RULES).toMatch(/images only by their full path inside your folder/);
    expect(OPEN_BOTS_RULES).toMatch(/Library's Pages, where it can't load anything from the internet/);
    expect(OPEN_BOTS_RULES.indexOf("html_render")).toBeLessThan(OPEN_BOTS_RULES.indexOf("Without html_render, write it as Markdown in out/pages/"));
  });

  it("uses helpers with delegate_task when it has it, within the guard's limits", () => {
    const agents = renderPersonaFiles(plan().spec)["AGENTS.md"]!;
    expect(agents).toContain("- If you have the delegate_task tool, you can hand parallel or long pieces of a job to helpers.");
    expect(agents).toMatch(/A helper sees only the task you write, not this chat/);
    expect(agents).toMatch(/never in a worktree or another project/);
    expect(agents).toMatch(/At most 3 work at once and 24 start a day/);
    expect(agents).toMatch(/a helper can't start helpers/);
  });

  // Levels (docs/design/permissions-v07.md): at "important" an edit or a routine save runs with no card.
  it("says the owner's permission level decides what runs without a card", () => {
    expect(OPEN_BOTS_RULES).toContain("- You act within the permission level the owner set for you: what it allows runs right away, and anything else waits for the owner's approval on a card.");
    expect(OPEN_BOTS_RULES).not.toContain("Every tool that changes something waits for the owner's approval");
    expect(OPEN_BOTS_RULES).toContain('never ask the owner to "always allow" something');
  });

  it("asks for no secrets in chat and names no secret tool (request_secret stays closed)", () => {
    expect(OPEN_BOTS_RULES).toContain("- Never ask for passwords, API keys or tokens in chat; apps are connected in Connect apps.");
    expect(OPEN_BOTS_RULES).not.toMatch(/request_secret|secret card/i);
  });

  it("names the product OpenBots in every Bot's working rules", () => {
    const agents = renderPersonaFiles(plan().spec)["AGENTS.md"]!;
    expect(agents).toContain("## How you work in OpenBots");
    expect(agents).toContain("Links to Bots or skills go to Import in OpenBots");
    expect(OPEN_BOTS_RULES).not.toMatch(/open[- ]bots/i);
  });
});
