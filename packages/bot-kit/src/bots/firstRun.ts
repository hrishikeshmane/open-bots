/**
 * OpenBot's first run (first-run UX; Grok Bot's first run is the reference): OpenBots' own
 * scripted messages in OpenBot's chat, never model output and never a model turn. It says hello,
 * asks what to call the owner (the answer goes to USER.md), then what to call the Bot (a new name
 * renames it; leaving it keeps OpenBot), says what it can do and offers Gmail and Google Calendar. Its progress is
 * BotState.firstRun (`name` → `bot-name` → `done`), so a reload resumes where it was and a finished
 * one never plays again. The composer stays live: a message the owner sends first ends the script
 * (`skipFirstRun`), and that message is the first real turn.
 *
 * Pure: the chat (bot-web) shows `firstRunBubbles` as feed rows, paced `FIRST_RUN_PACE_MS` apart.
 */
import type { BotFirstRun } from "../domain/index.ts";
import { stripHiddenChars } from "./hidden.ts";
import { escapeImports } from "./persona.ts";

/** Grok's pacing: each bubble after the one before is answered, or this long after it shows. */
export const FIRST_RUN_PACE_MS = 600;
/** The Bot's name in the script, and the rename field's starting value. */
export const OPENBOT_NAME = "OpenBot";
/** The longest name either field takes. */
export const FIRST_RUN_NAME_MAX = 60;
/** The apps the last bubble offers (Executor slugs). */
export const FIRST_RUN_APPS: ReadonlyArray<string> = ["gmail", "google-calendar"];

export type FirstRunBubbleId = "hello" | "ask-name" | "ask-bot-name" | "about" | "connect" | "apps";

export interface FirstRunField {
  /** What the owner answered, or null while it waits. */
  readonly answer: string | null;
  /** The field's value to start from ("" for the owner's name, "OpenBot" for the Bot's). */
  readonly initial: string;
  /** Its accessible name and placeholder. */
  readonly label: string;
}

export interface FirstRunBubble {
  readonly id: FirstRunBubbleId;
  /** The bubble's words ("" for the apps row). */
  readonly text: string;
  readonly bullets?: ReadonlyArray<string>;
  /** An inline field (Enter saves). */
  readonly field?: FirstRunField;
  /** App cards (Executor slugs). */
  readonly apps?: ReadonlyArray<string>;
}

/** The script's words, exactly. */
export const FIRST_RUN_COPY = {
  hello: "Hi! I'm OpenBot, your assistant. I run on your own computer and keep working while you're away.",
  askName: "What should I call you?",
  askBotName: (name: string) => `Nice to meet you, ${name}. What would you like to call me?`,
  about: "A little about me:",
  aboutBullets: ["I keep working while you're away, on your own computer.", "I connect to your apps, like email and calendar, and use them like you do."],
  connect: "Connect your email and I'll find something I can take care of right away. Or tell me what you need help with.",
  /** The connect line when email can't be connected here, but other apps can. */
  connectOther: "Connect an app you use and I'll find something I can take care of right away. Or tell me what you need help with.",
  /** The connect line when no app can be connected here yet. */
  connectNone: "Tell me what you need help with, and I'll take it from there.",
  appsElsewhere: "Apps need another computer: this one can't run them.",
} as const;

/** How many app cards the first run offers at most. */
export const FIRST_RUN_APP_MAX = 2;

/** What the first run's last two bubbles say and show: the connect line and the app cards (slugs). */
export interface FirstRunOffer {
  readonly apps: ReadonlyArray<string>;
  readonly connect: string;
}

/**
 * What the first run's last bubbles offer, from the apps this install can connect now (`available`:
 * slugs, best first; v0.7 §0 "the first thing we promise must work"): Gmail and Google Calendar
 * when they are there, else the first ones that are (with words that don't promise email), else
 * no cards and only the invitation to ask.
 */
export function firstRunAppOffer(available: ReadonlyArray<string>): FirstRunOffer {
  const here = new Set(available);
  const preferred = FIRST_RUN_APPS.filter((slug) => here.has(slug));
  if (preferred.includes("gmail")) return { apps: preferred, connect: FIRST_RUN_COPY.connect };
  const apps = [...preferred, ...available.filter((slug) => !preferred.includes(slug))].slice(0, FIRST_RUN_APP_MAX);
  return { apps, connect: apps.length === 0 ? FIRST_RUN_COPY.connectNone : FIRST_RUN_COPY.connectOther };
}

/** The first run a new OpenBot starts with. */
export const FIRST_RUN_START: BotFirstRun = { script: "openbot", step: "name" };

/** The question it waits on, or null (done, or none). */
export function firstRunWaiting(firstRun: BotFirstRun | undefined | null): "name" | "bot-name" | null {
  return firstRun === undefined || firstRun === null || firstRun.step === "done" ? null : firstRun.step;
}

/**
 * The bubbles to show, in order. Until the owner says their name: hello and that question. Then
 * the rest: the Bot's name (its field stays open until Enter, or until the owner writes to it,
 * which keeps "OpenBot"), what it can do and the apps. An owner who wrote before saying their name
 * keeps only the hello (the open question goes, and nothing more is offered).
 */
export function firstRunBubbles(firstRun: BotFirstRun | undefined | null): ReadonlyArray<FirstRunBubble> {
  if (firstRun === undefined || firstRun === null) return [];
  const bubbles: Array<FirstRunBubble> = [{ id: "hello", text: FIRST_RUN_COPY.hello }];
  if (firstRun.step === "name") {
    bubbles.push({ id: "ask-name", text: FIRST_RUN_COPY.askName, field: { answer: null, initial: "", label: "Your name" } });
    return bubbles;
  }
  const ownerName = firstRun.ownerName;
  if (ownerName === undefined) return bubbles;
  bubbles.push({ id: "ask-name", text: FIRST_RUN_COPY.askName, field: { answer: ownerName, initial: "", label: "Your name" } });
  bubbles.push({
    id: "ask-bot-name",
    text: FIRST_RUN_COPY.askBotName(ownerName),
    field: { answer: firstRun.step === "done" ? (firstRun.botName ?? OPENBOT_NAME) : null, initial: OPENBOT_NAME, label: "My name" },
  });
  bubbles.push({ id: "about", text: FIRST_RUN_COPY.about, bullets: FIRST_RUN_COPY.aboutBullets });
  bubbles.push({ id: "connect", text: FIRST_RUN_COPY.connect });
  bubbles.push({ id: "apps", text: "", apps: FIRST_RUN_APPS });
  return bubbles;
}

/**
 * The connect bubble's words as the chat shows them, from what can be connected here: the offer's
 * line, the script's own with no offer (undefined: a computer that can't run apps, or a caller
 * that doesn't read them), or null while the list is still read (the bubble waits for its cards).
 */
export function firstRunConnectLine(offer: FirstRunOffer | null | undefined): string | null {
  return offer === undefined ? FIRST_RUN_COPY.connect : offer === null ? null : offer.connect;
}

/**
 * The script's last line so far, for the roster row's preview (a chat whose only messages are the
 * script's), or null with no first run. `offer` as the chat has it, so the row says what the chat says.
 */
export function firstRunLastLine(firstRun: BotFirstRun | undefined | null, offer?: FirstRunOffer | null): string | null {
  const lines = firstRunBubbles(firstRun).map((bubble) => (bubble.id === "connect" ? firstRunConnectLine(offer) : bubble.text));
  return lines.findLast((line): line is string => line !== null && line !== "") ?? null;
}

/** A name as either field saves it (one line, no invisible characters, at most 60), or null when there is none. */
export function cleanFirstRunName(raw: string): string | null {
  const name = stripHiddenChars(raw)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (name === "") return null;
  return [...name].slice(0, FIRST_RUN_NAME_MAX).join("").trim();
}

export type FirstRunStep = { readonly ok: true; readonly firstRun: BotFirstRun } | { readonly ok: false; readonly error: string };

/** The owner answered "What should I call you?": the script asks the Bot's name next. */
export function answerOwnerName(firstRun: BotFirstRun, raw: string): FirstRunStep {
  if (firstRun.step !== "name") return { ok: false, error: "That question was already answered." };
  const ownerName = cleanFirstRunName(raw);
  if (ownerName === null) return { ok: false, error: "Type a name first." };
  return { ok: true, firstRun: { ...firstRun, step: "bot-name", ownerName } };
}

/** The owner kept or changed the Bot's name (Enter): the script is done, nothing waits. */
export function answerBotName(firstRun: BotFirstRun, raw: string, now: string): FirstRunStep {
  if (firstRun.step !== "bot-name") return { ok: false, error: "That question was already answered." };
  const botName = cleanFirstRunName(raw) ?? OPENBOT_NAME;
  return { ok: true, firstRun: { ...firstRun, step: "done", botName, at: now } };
}

/** The owner wrote to the Bot before the script was done: it stops where it is, for good (the Bot's name stays). */
export function skipFirstRun(firstRun: BotFirstRun, now: string): BotFirstRun {
  return firstRun.step === "done" ? firstRun : { ...firstRun, step: "done", skipped: true, at: now };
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
