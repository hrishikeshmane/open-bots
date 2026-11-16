import { describe, expect, it } from "vite-plus/test";

import { decodeBotState } from "../domain/index.ts";
import {
  answerBotName,
  answerOwnerName,
  cleanFirstRunName,
  FIRST_RUN_COPY,
  FIRST_RUN_START,
  firstRunAppOffer,
  firstRunBubbles,
  firstRunConnectLine,
  firstRunLastLine,
  firstRunWaiting,
  OPENBOT_NAME,
  skipFirstRun,
  withOwnerName,
} from "./firstRun.ts";
import { renderMemoryFiles } from "./persona.ts";
import { draftFromTemplate, planNewBot } from "./plan.ts";
import { OPENBOT_TEMPLATE } from "./templates.ts";

const NOW = "2026-10-20T08:00:00.000Z";
const ids = (firstRun: Parameters<typeof firstRunBubbles>[0]) => firstRunBubbles(firstRun).map((bubble) => bubble.id);
const step = (result: ReturnType<typeof answerOwnerName>) => {
  if (!result.ok) throw new Error(result.error);
  return result.firstRun;
};

describe("OpenBot's first run, as a state machine", () => {
  it("says hello and asks the owner's name first", () => {
    expect(firstRunWaiting(FIRST_RUN_START)).toBe("name");
    const [hello, ask] = firstRunBubbles(FIRST_RUN_START);
    expect(hello).toEqual({ id: "hello", text: "Hi! I'm OpenBot, your assistant. I run on your own computer and keep working while you're away." });
    expect(ask).toEqual({ id: "ask-name", text: "What should I call you?", field: { answer: null, initial: "", label: "Your name" } });
    expect(firstRunBubbles(FIRST_RUN_START)).toHaveLength(2);
  });

  it("then asks the Bot's name, prefilled OpenBot, by the owner's name, and goes on without waiting for it", () => {
    const named = step(answerOwnerName(FIRST_RUN_START, "  Ada  "));
    expect(named).toEqual({ script: "openbot", step: "bot-name", ownerName: "Ada" });
    expect(firstRunWaiting(named)).toBe("bot-name");
    const bubbles = firstRunBubbles(named);
    expect(bubbles.map((bubble) => bubble.id)).toEqual(["hello", "ask-name", "ask-bot-name", "about", "connect", "apps"]);
    expect(bubbles[1]!.field?.answer).toBe("Ada");
    expect(bubbles[2]).toEqual({ id: "ask-bot-name", text: "Nice to meet you, Ada. What would you like to call me?", field: { answer: null, initial: "OpenBot", label: "My name" } });
    expect(bubbles[3]).toEqual({ id: "about", text: "A little about me:", bullets: ["I keep working while you're away, on your own computer.", "I connect to your apps, like email and calendar, and use them like you do."] });
    expect(bubbles[4]!.text).toBe("Connect your email and I'll find something I can take care of right away. Or tell me what you need help with.");
    expect(bubbles[5]!.apps).toEqual(["gmail", "google-calendar"]);
  });

  it("is done once the Bot's name is kept or changed, and waits on nothing", () => {
    const named = step(answerOwnerName(FIRST_RUN_START, "Ada"));
    const done = step(answerBotName(named, "Penny", NOW));
    expect(done).toEqual({ script: "openbot", step: "done", ownerName: "Ada", botName: "Penny", at: NOW });
    expect(firstRunWaiting(done)).toBeNull();
    const bubbles = firstRunBubbles(done);
    expect(bubbles.map((bubble) => bubble.id)).toEqual(["hello", "ask-name", "ask-bot-name", "about", "connect", "apps"]);
    expect(bubbles[2]!.field?.answer).toBe("Penny");
    // Leaving the name as it is keeps OpenBot.
    expect(step(answerBotName(named, "   ", NOW)).botName).toBe(OPENBOT_NAME);
  });

  it("answers each question once, and needs a name", () => {
    expect(answerOwnerName(FIRST_RUN_START, " \u200b ")).toEqual({ ok: false, error: "Type a name first." });
    const named = step(answerOwnerName(FIRST_RUN_START, "Ada"));
    expect(answerOwnerName(named, "Bob").ok).toBe(false);
    expect(answerBotName(FIRST_RUN_START, "Penny", NOW).ok).toBe(false);
    const done = step(answerBotName(named, "Penny", NOW));
    expect(answerBotName(done, "Other", NOW).ok).toBe(false);
  });

  it("stops for good when the owner writes first", () => {
    // Before saying their name: only the hello stays.
    const early = skipFirstRun(FIRST_RUN_START, NOW);
    expect(early).toEqual({ script: "openbot", step: "done", skipped: true, at: NOW });
    expect(ids(early)).toEqual(["hello"]);
    // After: all of it, the Bot's name kept as OpenBot.
    const named = step(answerOwnerName(FIRST_RUN_START, "Ada"));
    const later = skipFirstRun(named, NOW);
    expect(ids(later)).toEqual(["hello", "ask-name", "ask-bot-name", "about", "connect", "apps"]);
    expect(firstRunBubbles(later)[2]!.field?.answer).toBe("OpenBot");
    expect(firstRunWaiting(later)).toBeNull();
    // A finished one stays as it is.
    const done = step(answerBotName(named, "Penny", NOW));
    expect(skipFirstRun(done, "2026-10-21T00:00:00.000Z")).toBe(done);
    expect(ids(undefined)).toEqual([]);
  });

  it("every step is a valid BotState.firstRun", () => {
    const state = (firstRun: unknown) => decodeBotState({ ...baseState, firstRun }).firstRun;
    const named = step(answerOwnerName(FIRST_RUN_START, "Ada Lovelace-King"));
    for (const firstRun of [FIRST_RUN_START, named, step(answerBotName(named, "Penny", NOW)), skipFirstRun(named, NOW)]) expect(state(firstRun)).toEqual(firstRun);
  });
});

describe("names", () => {
  it("are one line, without invisible characters, at most 60", () => {
    expect(cleanFirstRunName(" Ada\n Lovelace ")).toBe("Ada Lovelace");
    expect(cleanFirstRunName("A\u202eda")).toBe("Ada");
    expect(cleanFirstRunName("x".repeat(80))).toHaveLength(60);
    expect(cleanFirstRunName("\t")).toBeNull();
  });

  it("go into USER.md's Name line, escaped", () => {
    const seed = renderMemoryFiles(planNewBot({ draft: draftFromTemplate(OPENBOT_TEMPLATE, { model: { instanceId: "claude-bots", model: "haiku" }, avatar: OPENBOT_TEMPLATE.avatar }), template: OPENBOT_TEMPLATE, context: context() }).spec)["USER.md"]!;
    expect(seed).toContain("- Name:\n");
    const filled = withOwnerName(seed, "Ada");
    expect(filled).toContain("- Name: Ada\n");
    expect(filled.replace("- Name: Ada", "- Name:")).toBe(seed);
    // Again: the line is replaced, not added.
    expect(withOwnerName(filled, "Ada L")).toContain("- Name: Ada L\n");
    expect(withOwnerName(filled, "Ada L").match(/- Name:/g)).toHaveLength(1);
    // Claude would load an @path: escaped.
    expect(withOwnerName(seed, "a @notes/x.md")).toContain("- Name: a \\@notes/x.md");
    // No Name line: one under the heading.
    expect(withOwnerName("# About you\n\n- Time zone:\n", "Ada")).toBe("# About you\n\n- Name: Ada\n\n- Time zone:\n");
    expect(withOwnerName(seed, "  ")).toBe(seed);
  });

  it("the copy says no internal words", () => {
    const words = JSON.stringify(FIRST_RUN_COPY);
    for (const banned of [/\bT3\b/, /thread/i, /seat/i, /Executor/]) expect(words).not.toMatch(banned);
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

describe("the apps the first run offers", () => {
  it("offers Gmail and Calendar only where they can be connected, else what can, else none", () => {
    expect(firstRunAppOffer(["notion", "gmail", "google-calendar", "linear"])).toEqual({ apps: ["gmail", "google-calendar"], connect: FIRST_RUN_COPY.connect });
    expect(firstRunAppOffer(["notion", "linear", "atlassian"])).toEqual({ apps: ["notion", "linear"], connect: FIRST_RUN_COPY.connectOther });
    expect(firstRunAppOffer(["google-calendar", "notion"])).toEqual({ apps: ["google-calendar", "notion"], connect: FIRST_RUN_COPY.connectOther });
    expect(firstRunAppOffer([])).toEqual({ apps: [], connect: FIRST_RUN_COPY.connectNone });
  });

  it("gives the roster's preview the line the chat shows over the same cards (no email promised beside Notion)", () => {
    const done = { script: "openbot", step: "done", ownerName: "Ada", botName: "OpenBot", at: NOW } as const;
    const notion = firstRunAppOffer(["notion", "linear"]);
    expect(firstRunConnectLine(notion)).toBe(FIRST_RUN_COPY.connectOther);
    expect(firstRunLastLine(done, notion)).toBe(FIRST_RUN_COPY.connectOther);
    expect(firstRunLastLine(done, firstRunAppOffer([]))).toBe(FIRST_RUN_COPY.connectNone);
    expect(firstRunLastLine(done, firstRunAppOffer(["gmail"]))).toBe(FIRST_RUN_COPY.connect);
    // Still reading what can be connected: the chat holds the line back, so the preview says the one before it.
    expect(firstRunConnectLine(null)).toBeNull();
    expect(firstRunLastLine(done, null)).toBe(FIRST_RUN_COPY.about);
    // No offer at all (a computer that can't run apps): the script's own words, in both places.
    expect(firstRunLastLine(done)).toBe(FIRST_RUN_COPY.connect);
    expect(firstRunLastLine(FIRST_RUN_START, notion)).toBe(FIRST_RUN_COPY.askName);
  });
});
