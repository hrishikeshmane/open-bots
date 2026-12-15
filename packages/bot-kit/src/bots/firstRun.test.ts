import { describe, expect, it } from "vite-plus/test";

import { decodeBotState } from "../domain/index.ts";
import {
  cleanFirstRunName,
  finishFirstRun,
  FIRST_RUN_COPY,
  FIRST_RUN_START,
  firstRunBubbles,
  firstRunJobs,
  firstRunLastLine,
  firstRunNoticed,
  firstRunPhase,
  firstRunSeen,
  keepFirstRunNoticed,
  withOwnerName,
  type FirstRunBubble,
  type FirstRunFacts,
} from "./firstRun.ts";
import { renderMemoryFiles } from "./persona.ts";
import { draftFromTemplate, planNewBot } from "./plan.ts";
import { OPENBOT_TEMPLATE } from "./templates.ts";

const NOW = "2026-10-20T08:00:00.000Z";
const GMAIL = { slug: "gmail", name: "Gmail" };
const CALENDAR = { slug: "google-calendar", name: "Google Calendar" };
const NOTION = { slug: "notion", name: "Notion" };
const NOTHING: FirstRunFacts = { connected: [], connectable: [], appsHere: true, otherBots: 0 };
const facts = (change: Partial<FirstRunFacts> = {}): FirstRunFacts => ({ ...NOTHING, ...change });
const ids = (bubbles: ReadonlyArray<FirstRunBubble>) => bubbles.map((bubble) => bubble.id);
const jobsOf = (bubbles: ReadonlyArray<FirstRunBubble>) => bubbles.find((bubble) => bubble.id === "jobs");
const sentences = (text: string) => text.split(/(?<=\.)\s+/).filter((part) => part.length > 0);

describe("OpenBot's first run", () => {
  it("speaks first: a hello, what it sees, then the card of jobs", () => {
    const bubbles = firstRunBubbles(FIRST_RUN_START, { botName: "OpenBot", facts: NOTHING });
    expect(ids(bubbles)).toEqual(["hello", "noticed", "jobs"]);
    expect(bubbles[0]).toEqual({ id: "hello", text: FIRST_RUN_COPY.hello("OpenBot") });
    const card = jobsOf(bubbles);
    expect(card?.id === "jobs" && card.jobs).toHaveLength(3);
    expect(card?.id === "jobs" && card.other).toBe(FIRST_RUN_COPY.other);
  });

  it("says the Bot's own name, or OpenBot when it has none", () => {
    expect(firstRunBubbles(FIRST_RUN_START, { botName: "Penny", facts: null })[0]).toEqual({ id: "hello", text: FIRST_RUN_COPY.hello("Penny") });
    expect(firstRunBubbles(FIRST_RUN_START, { botName: "  ", facts: null })[0]).toEqual({ id: "hello", text: FIRST_RUN_COPY.hello("OpenBot") });
  });

  it("asks no names anywhere", () => {
    for (const firstRun of [FIRST_RUN_START, firstRunSeen(FIRST_RUN_START), finishFirstRun(FIRST_RUN_START, NOW, "picked")]) {
      const words = JSON.stringify(firstRunBubbles(firstRun, { facts: NOTHING }));
      expect(words).not.toMatch(/call you|call me|your name|my name/i);
    }
  });

  it("waits with only the hello while the facts are read", () => {
    expect(ids(firstRunBubbles(FIRST_RUN_START, { facts: null }))).toEqual(["hello"]);
  });

  it("shows nothing for a Bot without a first run", () => {
    expect(firstRunBubbles(undefined, { facts: NOTHING })).toEqual([]);
    expect(firstRunPhase(null)).toBeNull();
  });

  it("moves fresh → open → done, and a finished one stays finished", () => {
    expect(firstRunPhase(FIRST_RUN_START)).toBe("fresh");
    const seen = firstRunSeen(FIRST_RUN_START);
    expect(firstRunPhase(seen)).toBe("open");
    expect(firstRunSeen(seen)).toBe(seen);
    const picked = finishFirstRun(seen, NOW, "picked");
    expect(picked).toEqual({ script: "openbot", step: "done", at: NOW });
    const typed = finishFirstRun(seen, NOW, "typed");
    expect(typed).toEqual({ script: "openbot", step: "done", at: NOW, skipped: true });
    expect(finishFirstRun(picked, "2026-10-21T00:00:00.000Z", "typed")).toBe(picked);
    expect(firstRunSeen(picked)).toBe(picked);
  });

  it("drops the card once done, keeping the hello and what it saw", () => {
    expect(ids(firstRunBubbles(finishFirstRun(FIRST_RUN_START, NOW, "typed"), { facts: NOTHING }))).toEqual(["hello", "noticed"]);
  });

  it("loads an install stopped half-way through the old name script", () => {
    const state = (firstRun: unknown) => decodeBotState({ ...baseState, firstRun }).firstRun;
    const askingName = state({ script: "openbot", step: "name" });
    expect(firstRunPhase(askingName)).toBe("fresh");
    const askingBotName = state({ script: "openbot", step: "bot-name", ownerName: "Ada" });
    expect(firstRunPhase(askingBotName)).toBe("open");
    expect(ids(firstRunBubbles(askingBotName, { facts: NOTHING }))).toEqual(["hello", "noticed", "jobs"]);
    const done = finishFirstRun(askingBotName!, NOW, "picked");
    expect(done.ownerName).toBe("Ada");
    expect(state(done)).toEqual(done);
  });

  it("every step it writes is a valid BotState.firstRun", () => {
    const state = (firstRun: unknown) => decodeBotState({ ...baseState, firstRun }).firstRun;
    const seen = firstRunSeen(FIRST_RUN_START);
    for (const firstRun of [FIRST_RUN_START, seen, finishFirstRun(seen, NOW, "picked"), finishFirstRun(FIRST_RUN_START, NOW, "typed")]) expect(state(firstRun)).toEqual(firstRun);
  });

  it("shows what was brought in after the card, only with a title", () => {
    const imported = { title: "I brought in what you had before:", bullets: ["3 Bots", "Your notes"] };
    const bubbles = firstRunBubbles(FIRST_RUN_START, { facts: NOTHING, imported });
    expect(ids(bubbles)).toEqual(["hello", "noticed", "jobs", "imported"]);
    expect(bubbles[3]).toEqual({ id: "imported", text: imported.title, bullets: imported.bullets });
    expect(ids(firstRunBubbles(FIRST_RUN_START, { facts: NOTHING, imported: { title: " ", bullets: [] } }))).toEqual(["hello", "noticed", "jobs"]);
    expect(ids(firstRunBubbles(FIRST_RUN_START, { facts: NOTHING, imported: null }))).toEqual(["hello", "noticed", "jobs"]);
    // The bring-in offer waits under the card, and goes once something came over.
    expect(ids(firstRunBubbles(FIRST_RUN_START, { facts: NOTHING, bringIn: true }))).toEqual(["hello", "noticed", "jobs", "bring-in"]);
    expect(ids(firstRunBubbles(FIRST_RUN_START, { facts: NOTHING, bringIn: true, imported }))).toEqual(["hello", "noticed", "jobs", "imported"]);
    expect(firstRunLastLine(FIRST_RUN_START, { facts: NOTHING, bringIn: true })).toBe(FIRST_RUN_COPY.question);
  });

  it("an unanswered bring-in offer outlives the script: the owner's first message doesn't take it away (QA a-03, d-02)", () => {
    for (const how of ["picked", "typed"] as const) {
      const done = finishFirstRun(firstRunSeen(FIRST_RUN_START), NOW, how);
      expect(ids(firstRunBubbles(done, { facts: NOTHING, bringIn: true }))).toEqual(["hello", "noticed", "bring-in"]);
      // Answered (Not now: the caller passes bringIn false), or something came over: gone.
      expect(ids(firstRunBubbles(done, { facts: NOTHING, bringIn: false }))).toEqual(["hello", "noticed"]);
      expect(ids(firstRunBubbles(done, { facts: NOTHING, bringIn: true, imported: { title: "Here's what came over:", bullets: [] } }))).toEqual(["hello", "noticed", "imported"]);
      expect(firstRunLastLine(done, { facts: NOTHING, bringIn: true })).toBe(firstRunNoticed(NOTHING));
    }
  });

  it("what the Bot said it saw keeps its words once kept: more Bots or apps later change nothing (QA a-04)", () => {
    const said = firstRunNoticed(NOTHING);
    const kept = keepFirstRunNoticed(firstRunSeen(FIRST_RUN_START), said);
    expect(kept.noticed).toBe(said);
    const later = facts({ otherBots: 7, connected: [GMAIL] });
    for (const firstRun of [kept, finishFirstRun(kept, NOW, "typed")]) {
      expect(firstRunBubbles(firstRun, { facts: later }).find((bubble) => bubble.id === "noticed")).toEqual({ id: "noticed", text: said });
      // The card of jobs is live (it offers what can be done now); the line above it is a message.
      if (firstRun.step !== "done") expect(jobsOf(firstRunBubbles(firstRun, { facts: later }))).toBeDefined();
    }
    expect(firstRunLastLine(finishFirstRun(kept, NOW, "typed"), { facts: later })).toBe(said);
    // A finished script with its line kept needs no facts to show it.
    expect(ids(firstRunBubbles(finishFirstRun(kept, NOW, "picked"), { facts: null }))).toEqual(["hello", "noticed"]);
    // A running script still waits for the facts (its card needs them), so everything lands together.
    expect(ids(firstRunBubbles(kept, { facts: null }))).toEqual(["hello"]);
    // Not kept yet (stored before this): today's facts, as before.
    expect(firstRunBubbles(FIRST_RUN_START, { facts: later }).find((bubble) => bubble.id === "noticed")).toEqual({ id: "noticed", text: firstRunNoticed(later) });
  });

  it("keeps the line once, as one clean line, and a valid BotState.firstRun", () => {
    const kept = keepFirstRunNoticed(FIRST_RUN_START, "  I'm your only Bot so far,\n and\u200b no apps are connected yet. ");
    expect(kept.noticed).toBe("I'm your only Bot so far, and no apps are connected yet.");
    expect(keepFirstRunNoticed(kept, "You have 7 other Bots.")).toBe(kept);
    expect(keepFirstRunNoticed(FIRST_RUN_START, "   ")).toBe(FIRST_RUN_START);
    expect(keepFirstRunNoticed(FIRST_RUN_START, "x".repeat(401))).toBe(FIRST_RUN_START);
    expect(decodeBotState({ ...baseState, firstRun: finishFirstRun(kept, NOW, "typed") }).firstRun).toEqual(finishFirstRun(kept, NOW, "typed"));
  });

  it("the roster row reads the last line the chat shows", () => {
    expect(firstRunLastLine(FIRST_RUN_START, { facts: null })).toBe(FIRST_RUN_COPY.hello("OpenBot"));
    expect(firstRunLastLine(FIRST_RUN_START, { facts: NOTHING })).toBe(FIRST_RUN_COPY.question);
    expect(firstRunLastLine(finishFirstRun(FIRST_RUN_START, NOW, "typed"), { facts: NOTHING })).toBe(firstRunNoticed(NOTHING));
    expect(firstRunLastLine(undefined, { facts: NOTHING })).toBeNull();
  });
});

describe("what it sees", () => {
  it("reads well when everything is nothing yet", () => {
    expect(firstRunNoticed(NOTHING)).toBe("No apps are connected yet.");
    // D142.5: the second hello line, ten words (was 25, two ideas).
    expect(firstRunNoticed(facts({ connectable: [GMAIL] }))).toBe("No apps are connected yet. Connect one whenever you like.");
  });

  it("counts the other Bots", () => {
    expect(firstRunNoticed(facts({ otherBots: 1 }))).toMatch(/^You have one other Bot, /);
    expect(firstRunNoticed(facts({ otherBots: 4 }))).toMatch(/^You have 4 other Bots, /);
    expect(firstRunNoticed(facts({ otherBots: 1, connectable: [GMAIL] }))).toBe("You have one other Bot, and no apps are connected yet. Connect one whenever you like.");
  });

  it("names what is connected", () => {
    expect(firstRunNoticed(facts({ connected: [GMAIL] }))).toBe("I can already use Gmail.");
    expect(firstRunNoticed(facts({ connected: [GMAIL, CALENDAR] }))).toBe("I can already use Gmail and Google Calendar.");
    expect(firstRunNoticed(facts({ connected: [GMAIL, CALENDAR, NOTION, { slug: "linear", name: "Linear" }] }))).toBe("I can already use Gmail, Google Calendar and 2 more apps.");
  });

  it("says so when this computer can't run apps, and offers no app", () => {
    expect(firstRunNoticed(facts({ appsHere: false, connectable: [GMAIL] }))).toBe("Apps can't be connected on this computer. I can still research, plan and write with you.");
  });

  it("is at most two sentences, whatever the facts", () => {
    for (const appsHere of [true, false])
      for (const otherBots of [0, 1, 7])
        for (const connected of [[], [GMAIL], [GMAIL, CALENDAR, NOTION, NOTION]])
          for (const connectable of [[], [GMAIL]]) expect(sentences(firstRunNoticed({ appsHere, otherBots, connected, connectable })).length).toBeLessThanOrEqual(2);
  });
});

describe("the starter jobs", () => {
  const jobIds = (input: FirstRunFacts) => firstRunJobs(input).map((job) => job.id);

  it("with nothing connected: research, planning and a regular check", () => {
    expect(jobIds(NOTHING)).toEqual(["research", "plan", "watch"]);
    expect(firstRunJobs(NOTHING).every((job) => job.needs === null)).toBe(true);
  });

  it("email connected: an inbox job first; calendar too: a today job", () => {
    expect(jobIds(facts({ connected: [GMAIL] }))).toEqual(["inbox", "research", "plan"]);
    expect(jobIds(facts({ connected: [CALENDAR] }))).toEqual(["today", "research", "plan"]);
    expect(jobIds(facts({ connected: [CALENDAR, GMAIL] }))).toEqual(["inbox", "today", "research"]);
    expect(firstRunJobs(facts({ connected: [GMAIL] }))[0]!.needs).toBeNull();
  });

  it("an app that can be connected but isn't: its job says it needs it", () => {
    const jobs = firstRunJobs(facts({ connectable: [CALENDAR, GMAIL] }));
    expect(jobs.map((job) => job.id)).toEqual(["inbox", "research", "plan"]);
    expect(jobs[0]!.needs).toEqual(GMAIL);
    expect(firstRunJobs(facts({ connectable: [CALENDAR] }))[0]!.needs).toEqual(CALENDAR);
    // Not where apps can't run, and not for other apps.
    expect(jobIds(facts({ connectable: [GMAIL], appsHere: false }))).toEqual(["research", "plan", "watch"]);
    expect(jobIds(facts({ connectable: [NOTION] }))).toEqual(["research", "plan", "watch"]);
  });

  it("each has a short label and a whole message, all different", () => {
    const all = [...firstRunJobs(NOTHING), ...firstRunJobs(facts({ connected: [GMAIL, CALENDAR] }))];
    for (const job of all) {
      expect(job.label.length).toBeLessThanOrEqual(30);
      expect(job.message.length).toBeGreaterThan(job.label.length);
      expect(job.message).toMatch(/[.?]$/);
    }
    expect(new Set(all.map((job) => job.message)).size).toBe(new Set(all.map((job) => job.id)).size);
  });
});

describe("the words", () => {
  it("say no internal words and shout nowhere", () => {
    const shown = [
      FIRST_RUN_COPY.hello("OpenBot"),
      FIRST_RUN_COPY.question,
      FIRST_RUN_COPY.other,
      FIRST_RUN_COPY.needs("Gmail"),
      ...[NOTHING, facts({ appsHere: false }), facts({ connectable: [GMAIL] }), facts({ connected: [GMAIL], otherBots: 2 })].map(firstRunNoticed),
      ...firstRunJobs(facts({ connected: [GMAIL, CALENDAR] })).flatMap((job) => [job.label, job.message]),
      ...firstRunJobs(NOTHING).flatMap((job) => [job.label, job.message]),
    ].join("\n");
    for (const banned of [/\bT3\b/, /thread/i, /seat/i, /Executor/, /script/i, /provider/i, /instance/i, /sandbox/i, /!/]) expect(shown).not.toMatch(banned);
  });
});

describe("the owner's name in USER.md", () => {
  it("is one line, without invisible characters, at most 60", () => {
    expect(cleanFirstRunName(" Ada\n Lovelace ")).toBe("Ada Lovelace");
    expect(cleanFirstRunName("A\u202eda")).toBe("Ada");
    expect(cleanFirstRunName("x".repeat(80))).toHaveLength(60);
    expect(cleanFirstRunName("\t")).toBeNull();
  });

  it("goes into USER.md's Name line, escaped", () => {
    const seed = renderMemoryFiles(planNewBot({ draft: draftFromTemplate(OPENBOT_TEMPLATE, { model: { instanceId: "claude-bots", model: "haiku" }, avatar: OPENBOT_TEMPLATE.avatar }), template: OPENBOT_TEMPLATE, context: context() }).spec)["USER.md"]!;
    expect(seed).toContain("- Name:\n");
    const filled = withOwnerName(seed, "Ada");
    expect(filled).toContain("- Name: Ada\n");
    expect(filled.replace("- Name: Ada", "- Name:")).toBe(seed);
    expect(withOwnerName(filled, "Ada L").match(/- Name:/g)).toHaveLength(1);
    expect(withOwnerName(seed, "a @notes/x.md")).toContain("- Name: a \\@notes/x.md");
    expect(withOwnerName("# About you\n\n- Time zone:\n", "Ada")).toBe("# About you\n\n- Name: Ada\n\n- Time zone:\n");
    expect(withOwnerName(seed, "  ")).toBe(seed);
  });
});

const baseState = {
  stateVersion: 1,
  slug: "openbot",
  environmentId: "env-1",
  projectId: "proj-1",
  workspaceRoot: "/home/u/.openbots/projects/openbot",
  homeThreadId: "thread-1",
  placement: { section: "Daily", pinned: true, hidden: false },
  primary: false,
  providerInstanceId: "claude-bots",
  model: "haiku",
  install: { source: { kind: "template", uri: "template:openbot" }, specId: "openbot", version: "1.0.0", installedAt: NOW, baseFiles: {} },
  trust: { origin: "authored" },
  createdAt: NOW,
  updatedAt: NOW,
};

function context() {
  return { root: "/home/u/.openbots/projects", taken: new Set<string>(), now: NOW, createdWith: "OpenBots@0.0.0", driver: "claudeAgent" };
}
