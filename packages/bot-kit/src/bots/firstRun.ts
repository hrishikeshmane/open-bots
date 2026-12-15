/**
 * OpenBot's first run: OpenBots' own scripted rows in OpenBot's home chat, never model output and
 * never a model turn. Its goal is the shortest path to a first useful reply. The Bot speaks first
 * in two short bubbles (who it is, then what it sees on this install), then one card of starter
 * jobs. Picking a job sends that job's message as the owner's first message; the last choice
 * hands the owner the composer. Typing anything first ends the script too. It asks no names:
 * renaming lives in the Bot's settings.
 *
 * Progress is BotState.firstRun, so a reload resumes without replaying and a finished script never
 * plays again. Pure: the chat (bot-web FirstRun.tsx) shows `firstRunBubbles` as feed rows, paced
 * by `FIRST_RUN_PACE`.
 */
import type { BotFirstRun } from "../domain/index.ts";
import { FIRST_RUN_NOTICED_MAX } from "../domain/index.ts";
import { stripHiddenChars } from "./hidden.ts";
import { escapeImports } from "./persona.ts";

/**
 * Where the script is. `fresh`: nothing shown yet (it plays from the top). `open`: the card has
 * been shown and waits (a reload shows everything at once). `done`: a job was picked or the owner
 * wrote first; it never plays again.
 *
 * Stored as BotState.firstRun.step in the old name script's spellings, because the launcher's
 * BotState check accepts only those: `name` is fresh, `bot-name` is open. An install stopped
 * half-way through the old script loads as the same phases.
 */
export type FirstRunPhase = "fresh" | "open" | "done";

const PHASE_OF_STEP: Readonly<Record<BotFirstRun["step"], FirstRunPhase>> = { name: "fresh", "bot-name": "open", done: "done" };

/** The first run a new OpenBot starts with. */
export const FIRST_RUN_START: BotFirstRun = { script: "openbot", step: "name" };

/** The script's phase, or null when the Bot has none (any Bot but OpenBot). */
export function firstRunPhase(firstRun: BotFirstRun | undefined | null): FirstRunPhase | null {
  return firstRun === undefined || firstRun === null ? null : PHASE_OF_STEP[firstRun.step];
}

/** The card has been shown: from here a reload shows the script at once. Unchanged past that. */
export function firstRunSeen(firstRun: BotFirstRun): BotFirstRun {
  return firstRun.step === "name" ? { ...firstRun, step: "bot-name" } : firstRun;
}

/**
 * The second bubble's words kept as they first showed (BotState.firstRun.noticed): from then on it
 * says what it said, however many Bots or apps come later (a message never changes its words).
 * Unchanged when kept already, or when the line can't be kept as one clean line.
 */
export function keepFirstRunNoticed(firstRun: BotFirstRun, noticed: string): BotFirstRun {
  if (firstRun.noticed !== undefined) return firstRun;
  const line = stripHiddenChars(noticed).replace(/\s+/g, " ").trim();
  if (line === "" || line.length > FIRST_RUN_NOTICED_MAX) return firstRun;
  return { ...firstRun, noticed: line };
}

/** The script ends for good: a job was picked, or the owner wrote first (`typed`, kept as `skipped`). */
export function finishFirstRun(firstRun: BotFirstRun, now: string, how: "picked" | "typed"): BotFirstRun {
  if (firstRun.step === "done") return firstRun;
  return { ...firstRun, step: "done", at: now, ...(how === "typed" ? { skipped: true } : {}) };
}

/** Milliseconds before each bubble: the first after the chat opens, the next ones after the one before. */
export const FIRST_RUN_PACE = { first: 300, next: 700, imported: 500 } as const;

/** The Bot's name in the script when the chat doesn't know it. */
export const OPENBOT_NAME = "OpenBot";

/** An app as the script names it. */
export interface FirstRunApp {
  readonly slug: string;
  readonly name: string;
}

/** Plain facts the chat already reads about this install. The script says only what these say. */
export interface FirstRunFacts {
  /** Apps that are connected, best first. */
  readonly connected: ReadonlyArray<FirstRunApp>;
  /** Apps that can be connected here now and are not yet, best first. */
  readonly connectable: ReadonlyArray<FirstRunApp>;
  /** Whether this computer can run apps at all. */
  readonly appsHere: boolean;
  /** How many Bots there are besides this one. */
  readonly otherBots: number;
}

/** A starter job on the card. */
export interface FirstRunJob {
  readonly id: "inbox" | "today" | "research" | "plan" | "watch";
  /** The row's words. */
  readonly label: string;
  /** What picking it sends, as the owner's first message. */
  readonly message: string;
  /** It needs this app, which is not connected yet: picking it opens Connect apps there and sends nothing. */
  readonly needs: FirstRunApp | null;
}

/** A summary of what was brought in from another tool, as one more Bot bubble (bot-web firstRunImport.ts). */
export interface FirstRunImported {
  readonly title: string;
  readonly bullets: ReadonlyArray<string>;
}

export type FirstRunBubble =
  | { readonly id: "hello"; readonly text: string }
  | { readonly id: "noticed"; readonly text: string }
  /** A Bot's hello (intro.ts `introHello`): its second line, one way to start. */
  | { readonly id: "start"; readonly text: string }
  | { readonly id: "jobs"; readonly question: string; readonly jobs: ReadonlyArray<FirstRunJob>; readonly other: string }
  /** The offer to bring in what the owner had in Claude Code and Codex (bot-web mounts the import unit's card). */
  | { readonly id: "bring-in" }
  | { readonly id: "imported"; readonly text: string; readonly bullets: ReadonlyArray<string> };

/** The script's own words, apart from the ones built from facts below. */
export const FIRST_RUN_COPY = {
  hello: (name: string) => `Hi, I'm ${name}, an assistant that runs on your own computer.`,
  question: "What should I take on first?",
  other: "I'll type my own",
  needs: (app: string) => `Connect ${app} first`,
} as const;

const GMAIL = "gmail";
const CALENDAR = "google-calendar";

/** The starter jobs, in the order they fill the card. */
const JOBS: ReadonlyArray<Omit<FirstRunJob, "needs"> & { readonly app?: string }> = [
  { id: "inbox", app: GMAIL, label: "Sort out my inbox", message: "Go through my inbox and tell me what needs a reply from me, most urgent first, with why and a draft where it helps. Don't send anything." },
  { id: "today", app: CALENDAR, label: "Walk me through today", message: "Look at my calendar for today and give me a short rundown: what's on, what to prepare for, and when I'm free. Tell me if something looks missing, and don't change anything." },
  { id: "research", label: "Look into something for me", message: "I'd like you to research something for me. Ask me what it is, then come back with a short summary and your sources." },
  { id: "plan", label: "Map out my week", message: "Help me map out my week. Ask me what's on my plate, then turn it into a simple day-by-day plan, and tell me if it won't all fit." },
  { id: "watch", label: "Keep an eye on something", message: "I'd like you to check on something for me regularly. Ask me what to watch, how often, and when it's worth telling me, then set it up as a routine." },
];

/** How many jobs the card offers, before its last choice. */
export const FIRST_RUN_JOB_COUNT = 3;

/**
 * The card's jobs for these facts: an inbox job when email is connected, a today job when the
 * calendar is, else one of them marked as needing its app when it can be connected here, then
 * general ones (research, planning, a regular check) to make three.
 */
export function firstRunJobs(facts: FirstRunFacts): ReadonlyArray<FirstRunJob> {
  const connected = new Set(facts.connected.map((app) => app.slug));
  const picked: Array<FirstRunJob> = [];
  for (const job of JOBS) {
    if (job.app !== undefined && connected.has(job.app)) picked.push({ id: job.id, label: job.label, message: job.message, needs: null });
  }
  if (picked.length === 0 && facts.appsHere) {
    const job = JOBS.find((candidate) => candidate.app !== undefined && facts.connectable.some((app) => app.slug === candidate.app));
    const app = job === undefined ? undefined : facts.connectable.find((candidate) => candidate.slug === job.app);
    if (job !== undefined && app !== undefined) picked.push({ id: job.id, label: job.label, message: job.message, needs: app });
  }
  for (const job of JOBS) {
    if (picked.length >= FIRST_RUN_JOB_COUNT) break;
    if (job.app === undefined) picked.push({ id: job.id, label: job.label, message: job.message, needs: null });
  }
  return picked.slice(0, FIRST_RUN_JOB_COUNT);
}

function listed(names: ReadonlyArray<string>): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** How many connected apps the second bubble names before it counts the rest. */
const NAMED_APPS = 3;

/**
 * The second bubble: what the Bot sees on this install, in at most two short sentences, from the
 * facts only (what is connected, what could be, whether apps run here at all, and how many other
 * Bots there are, said only when there are some: a first run's Bot being the only one is no news).
 */
export function firstRunNoticed(facts: FirstRunFacts): string {
  const others = Math.max(0, Math.floor(facts.otherBots));
  const bots = others === 0 ? null : others === 1 ? "You have one other Bot" : `You have ${others} other Bots`;
  // "You have one other Bot, and …" when there are others; else the clause alone, as its own sentence.
  const lead = (clause: string) => (bots === null ? `${clause[0]!.toUpperCase()}${clause.slice(1)}` : `${bots}, and ${clause}`);
  const names = facts.connected.map((app) => app.name);
  const shown = names.length > NAMED_APPS ? [...names.slice(0, NAMED_APPS - 1), `${names.length - NAMED_APPS + 1} more apps`] : names;
  if (!facts.appsHere) return `${lead("apps can't be connected on this computer.")} I can still research, plan and write with you.`;
  if (names.length > 0) return lead(`I can already use ${listed(shown)}.`);
  if (facts.connectable.length > 0) return `${lead("no apps are connected yet.")} Connect one whenever you like.`;
  return lead("no apps are connected yet.");
}

/**
 * The bubbles to show, in order. `facts` null: still being read, so only the hello shows (the
 * rest waits for them), unless the script is finished and its second line is kept. A finished
 * script keeps the hello and what it saw, in the words it first used (`noticed`); its card is gone,
 * an unanswered bring-in offer stays, and the owner's first message stands where it was.
 */
export function firstRunBubbles(
  firstRun: BotFirstRun | undefined | null,
  input: {
    readonly botName?: string | null | undefined;
    readonly facts: FirstRunFacts | null;
    readonly imported?: FirstRunImported | null | undefined;
    /** The bring-in offer may show under the card: on the computer, not yet answered. */
    readonly bringIn?: boolean | undefined;
  },
): ReadonlyArray<FirstRunBubble> {
  const phase = firstRunPhase(firstRun);
  if (phase === null || firstRun === null || firstRun === undefined) return [];
  const name = input.botName?.trim() || OPENBOT_NAME;
  const bubbles: Array<FirstRunBubble> = [{ id: "hello", text: FIRST_RUN_COPY.hello(name) }];
  // What it saw, as it first said it once kept; a finished script needs no facts beyond that.
  const { facts } = input;
  const kept = firstRun.noticed ?? null;
  if (facts === null) {
    if (phase !== "done" || kept === null) return bubbles;
    bubbles.push({ id: "noticed", text: kept });
  } else {
    bubbles.push({ id: "noticed", text: kept ?? firstRunNoticed(facts) });
    if (phase !== "done") bubbles.push({ id: "jobs", question: FIRST_RUN_COPY.question, jobs: firstRunJobs(facts), other: FIRST_RUN_COPY.other });
  }
  const imported = input.imported ?? null;
  const cameOver = imported !== null && imported.title.trim() !== "";
  // The offer stays until it is answered (Not now, or something came over), past the script's end:
  // the owner's first message never takes an offer they didn't answer with it.
  if (input.bringIn === true && !cameOver) bubbles.push({ id: "bring-in" });
  if (cameOver) bubbles.push({ id: "imported", text: imported.title, bullets: imported.bullets });
  return bubbles;
}

/** A bubble's words as one line (the roster row's preview reads the last one). */
export function firstRunBubbleLine(bubble: FirstRunBubble): string {
  return bubble.id === "jobs" ? bubble.question : bubble.id === "bring-in" ? "" : bubble.text;
}

/**
 * The script's last line so far, for the roster row's preview (a chat whose only messages are the
 * script's), or null with no first run. Same inputs as the chat, so the row says what the chat says.
 */
export function firstRunLastLine(firstRun: BotFirstRun | undefined | null, input: Parameters<typeof firstRunBubbles>[1]): string | null {
  // The offer has no words of the Bot's: the row reads the line before it.
  const last = firstRunBubbles(firstRun, input).findLast((bubble) => bubble.id !== "bring-in");
  return last === undefined ? null : firstRunBubbleLine(last);
}

/** The longest name `withOwnerName` writes. */
export const FIRST_RUN_NAME_MAX = 60;

/** A name as USER.md takes it (one line, no invisible characters, at most 60), or null when there is none. */
export function cleanFirstRunName(raw: string): string | null {
  const name = stripHiddenChars(raw)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (name === "") return null;
  return [...name].slice(0, FIRST_RUN_NAME_MAX).join("").trim();
}

/**
 * USER.md with the owner's name filled in: its `- Name:` line (the seed's first question) says it,
 * or a new one goes under the heading when the file has none. Written as persona text: invisible
 * characters dropped and every `@` escaped (Claude would load an `@path`).
 */
export function withOwnerName(userMd: string, name: string): string {
  const clean = escapeImports(cleanFirstRunName(name) ?? "");
  if (clean === "") return userMd;
  const line = `- Name: ${clean}`;
  if (/^- Name:.*$/m.test(userMd)) return userMd.replace(/^- Name:.*$/m, () => line);
  const heading = /^# .*$/m.exec(userMd);
  if (heading === null) return `${line}\n${userMd}`;
  const at = heading.index + heading[0].length;
  return `${userMd.slice(0, at)}\n\n${line}${userMd.slice(at)}`;
}
