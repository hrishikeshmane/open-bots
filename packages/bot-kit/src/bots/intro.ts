/**
 * The creation intro turn (PLAN "v1 scope after research 16" #7, research 16b §9.1): the one
 * first message open-bots sends into a new Bot's home chat, the first time the owner opens it.
 * It asks the Bot to restate its role and what it will and won't do, to list the apps it was
 * given, and to ask the owner 2–3 short questions. The answers are ordinary messages; the
 * persona (OPEN_BOTS_RULES) has the Bot record them in USER.md and MEMORY.md.
 *
 * T3 only takes user-role messages, so the text says plainly that open-bots wrote it, and its
 * first line is INTRO_MARKER: the chat shows it as a centered "Getting to know you" chip, never
 * as the owner's bubble (`isIntroMessage`, used by chat/feed.ts).
 *
 * Sent once: its T3 command and message ids derive from the home thread (`introIds`), and T3
 * replays an accepted command instead of starting a second turn; BotState.intro records the
 * outcome, so a reload doesn't try again. No persona-diff interview in v1.
 *
 * Every word of the message is ours (template topics, app names from validated slugs): no
 * owner- or import-supplied text goes into it.
 */
import type { BotSpec, BotState } from "../domain/index.ts";
import { appName } from "./apps.ts";
import { BLANK_INTRO_TOPICS, BLANK_WITHOUT_APPS, findTemplate, type BotTemplate } from "./templates.ts";

/**
 * The intro's first line, exactly. An id, not display text: it kept its spelling when the
 * product became OpenBots, so intros already in chats (and the fake agent's match) still count.
 */
export const INTRO_MARKER = "[open-bots intro]";
/** The most the intro's reply says before its questions (the owner reads it, then answers the card). */
export const INTRO_WORDS_BEFORE_QUESTIONS = 60;

/** The sentence the intro asks the Bot's hello to end with, exactly (search finds the hello by it). */
export const INTRO_HELLO_END = "Tell me what you need.";

/** What the chat's chip says instead of showing the message. */
export const INTRO_TITLE = "Getting to know you";

const MARKER_LINE = /^\s*\[open-bots intro\][^\S\r\n]*(?:\r?\n|$)/;

/** A message open-bots sent as a Bot's intro turn: its first line is INTRO_MARKER. */
export function isIntroMessage(text: string): boolean {
  return MARKER_LINE.test(text);
}

/** The intro without its marker line (what the chip shows on hover). */
export function introBody(text: string): string {
  return text.replace(MARKER_LINE, "").trim();
}

/**
 * The intro's T3 ids, fixed per home thread: sending again with the same command id makes T3
 * replay its receipt (no second turn), and the message id lets anyone find the intro. `attempt`
 * 2, 3… are the ids of an intro restarted because the one before was cut off (`introCutOff`):
 * fixed too, so two tabs restarting it at once still start one turn.
 */
export function introIds(homeThreadId: string, attempt = 1): { readonly commandId: string; readonly messageId: string } {
  const id = attempt <= 1 ? `openbots-intro:${homeThreadId}` : `openbots-intro:${homeThreadId}:${Math.floor(attempt)}`;
  return { commandId: id, messageId: id };
}

/** Which intro attempt a T3 message id is in this thread (1 for the first), or null for any other message. */
export function introAttemptOf(threadId: string, messageId: string | null | undefined): number | null {
  if (typeof messageId !== "string") return null;
  const base = `openbots-intro:${threadId}`;
  if (messageId === base) return 1;
  if (!messageId.startsWith(`${base}:`)) return null;
  const rest = messageId.slice(base.length + 1);
  return /^[1-9][0-9]{0,3}$/.test(rest) && Number(rest) >= 2 ? Number(rest) : null;
}

/** T3 run states of a turn that ended without finishing (a restart or Stop interrupts it; a failure). */
const UNFINISHED_RUN_STATES = new Set(["interrupted", "failed", "cancelled"]);

export interface IntroCutOffInput {
  readonly threadId: string;
  /** The thread's runs (ordinal order or not), each with the message that started it. */
  readonly runs: ReadonlyArray<{ readonly id?: string; readonly ordinal: number; readonly status: string; readonly userMessageId: string }>;
  /** Something is running, or waits for the owner (a card), or is queued: not stuck. */
  readonly busy: boolean;
  /**
   * BotState.intro.attempt: the highest attempt whose ids were used, a refused one included (it
   * has no run, and T3 refuses its command id for good, RC-17 follow-up).
   */
  readonly storedAttempt?: number | undefined;
}

/**
 * Whether the Bot's intro was cut off and nothing came after it (RC-17): the thread's latest run
 * is an intro attempt's and it ended unfinished (a server restart or Stop interrupted it, or it
 * failed). Then `attempt` is the next attempt's number for `introIds`: past both that run's and
 * the stored one, so an attempt T3 refused is never sent again. Null otherwise: a
 * completed intro is never offered again (sent once), and once the owner moved on (a later run,
 * a queued message) the chat is no longer stuck on it.
 */
export function introCutOff(input: IntroCutOffInput): IntroCutOff | null {
  if (input.busy || input.runs.length === 0) return null;
  const latest = input.runs.reduce((newest, run) => (run.ordinal > newest.ordinal ? run : newest));
  const attempt = introAttemptOf(input.threadId, latest.userMessageId);
  if (attempt === null || !UNFINISHED_RUN_STATES.has(latest.status)) return null;
  const stored = Number.isInteger(input.storedAttempt) ? input.storedAttempt! : 0;
  return { attempt: Math.max(attempt, stored) + 1, failed: latest.status === "failed", runId: latest.id ?? null };
}

export interface IntroCutOff {
  /** The next attempt's number for `introIds`. */
  readonly attempt: number;
  /**
   * The intro's turn failed (an error, e.g. a model this account can't use) rather than being cut
   * off by a restart or Stop: the chat says so, not "cut off" (fresh-install QA FI-12).
   */
  readonly failed: boolean;
  /** That turn's run (its error card is the one to read), when the runs carry ids. */
  readonly runId: string | null;
}

/**
 * The attempt the first send of a pending intro uses: 1, or past one T3 refused before (its
 * command id is refused for good after).
 */
export function introFirstAttempt(intro: { readonly attempt?: number | undefined } | null | undefined): number {
  return Number.isInteger(intro?.attempt) ? intro!.attempt! + 1 : 1;
}

/** Drivers whose agent has a native "ask the user" tool that T3 turns into its question card. */
const QUESTION_TOOLS: Readonly<Record<string, string>> = { claudeAgent: "AskUserQuestion" };

/** The tool the Bot asks its questions with (Claude's AskUserQuestion → T3's question card), or null for plain text. */
export function introQuestionTool(driver: string | null | undefined): string | null {
  return driver && Object.hasOwn(QUESTION_TOOLS, driver) ? QUESTION_TOOLS[driver]! : null;
}

/** The first-party template a Bot was created from (BotState.install.source `template:<id>`), if any. */
export function introTemplateOf(state: Pick<BotState, "install"> | null | undefined): BotTemplate | undefined {
  const source = state?.install.source;
  if (source?.kind !== "template" || !source.uri?.startsWith("template:")) return undefined;
  return findTemplate(source.uri.slice("template:".length));
}

/** One app the launcher granted the Bot (its allowlist entry). */
export interface IntroGrant {
  readonly slug: string;
  readonly classes: ReadonlyArray<string>;
}

/**
 * What Connect apps can offer on this install (bot-kit connectors `appsListedHere`, read as Connect
 * apps reads it), so the intro never promises an app the owner can't find there.
 */
export interface IntroAppsHere {
  /** False when this computer can't run apps (`appsHostProblem`): no app is promised. */
  readonly canRun: boolean;
  /** Connect apps' cards (id and name), or null while that isn't known (apps are off: it lists the feed once on). */
  readonly listed: ReadonlyArray<{ readonly id: string; readonly name: string }> | null;
}

export interface IntroInput {
  readonly spec: Pick<BotSpec, "requiredConnectors">;
  /** The template it was created from (`introTemplateOf`); undefined for a blank Bot. */
  readonly template?: BotTemplate | undefined;
  /** The provider driver it runs on (claudeAgent asks through AskUserQuestion; codex has no apps). */
  readonly driver?: string | null;
  /** The apps the launcher granted it now, or null when that isn't known. */
  readonly granted: ReadonlyArray<IntroGrant> | null;
  /** What Connect apps can offer here; null or absent when that isn't known (any suggested app may be named). */
  readonly appsHere?: IntroAppsHere | null | undefined;
  /** The owner restarted an intro that was cut off (`introCutOff`): it says so and starts over. */
  readonly restart?: boolean;
}

const CLASS_WORDS: Readonly<Record<string, string>> = { read: "read", write: "write", outbound: "send", destructive: "delete", financial: "payments" };

const list = (items: ReadonlyArray<string>) =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** Lower-case, accents gone: how a slug's name is matched against a card's ("Atlassian (Jira, Confluence)" lists Jira). */
const fold = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Whether Connect apps lists the app a template names by slug: by id, by name, or inside a card's "(…, …)". */
export function introAppListed(slug: string, listed: ReadonlyArray<{ readonly id: string; readonly name: string }>): boolean {
  const name = fold(appName(slug));
  return listed.some((app) => app.id === slug || fold(app.name) === name || fold(app.name).split(/[(),]/).map((part) => part.trim()).includes(name));
}

/**
 * What the Bot says when it has no apps: the helpful ones Connect apps lists here, or (none can
 * be connected here) what it does without them and how apps get added later. Never a promise the
 * owner can't keep from this install.
 */
function noAppsTail(input: IntroInput, suggested: ReadonlyArray<string>): string {
  const here = input.appsHere ?? null;
  const without = input.template?.withoutApps ?? BLANK_WITHOUT_APPS;
  if (here !== null && !here.canRun) {
    return `. Apps can't run on this computer, so promise none: say in one line what you do without them (for example: ${without}), and that apps can be added later in Connect apps, from another computer that can run them.`;
  }
  const offered = here?.listed == null ? suggested : suggested.filter((slug) => introAppListed(slug, here.listed!));
  if (offered.length > 0) return `, and name the ones that would help most (${list(offered.map(appName))}): the owner connects them in Connect apps.`;
  if (suggested.length > 0) {
    return `. The apps that would help aren't in Connect apps here, so promise none: say in one line what you do without them (for example: ${without}), and that apps can be added later in Connect apps.`;
  }
  return "";
}

function appsLine(input: IntroInput): string {
  const granted = input.granted ?? [];
  const grantedSlugs = new Set(granted.map((grant) => grant.slug));
  const suggested = [...new Set(input.spec.requiredConnectors.map((connector) => connector.app))].filter((app) => !grantedSlugs.has(app));
  if (input.granted === null) {
    const tail = noAppsTail(input, suggested);
    return `list the apps you were given: only ones whose tools you actually have (connected apps are tools of the \`connectors\` server). If you have none, say so${tail || " in a few words."}`;
  }
  if (granted.length === 0) {
    const tail = noAppsTail(input, suggested);
    return tail ? `you have none yet. Say so${tail}` : "you have none. Say so in a few words.";
  }
  const named = granted.map((grant) => `${appName(grant.slug)} (${grant.classes.map((cls) => CLASS_WORDS[cls] ?? cls).join(", ")})`);
  return `OpenBots gave you ${list(named)}. Name them in one line, only ones whose tools you actually have; say if one seems missing.`;
}

/** The intro message: INTRO_MARKER, who sent it, and the three asks. */
export function introMessage(input: IntroInput): string {
  const tool = introQuestionTool(input.driver);
  const topics = input.template?.introTopics ?? BLANK_INTRO_TOPICS;
  const origin = input.template ? `from the ${input.template.name} template` : "from scratch";
  const apps = input.driver !== "codex";
  return [
    INTRO_MARKER,
    input.restart
      ? `This message is from OpenBots, not from your owner. Your owner created you ${origin}, and your first intro was cut off before it finished. Your owner asked OpenBots to start it again: begin from the top, skip any question they already answered above, and finish anything you were saving from their answers.`
      : `This message is from OpenBots, not from your owner. Your owner just created you ${origin}; OpenBots sends this once, so you can introduce yourself before any real work.`,
    "",
    `Reply to your owner in one short message. Everything you write before your questions stays under ${INTRO_WORDS_BEFORE_QUESTIONS} words:`,
    "",
    `1. **Your role**, in 1–2 short sentences: start with "Hi, I'm" and your name, say what you'll do for them, then end with exactly "${INTRO_HELLO_END}" Don't name any files.`,
    // Codex Bots can't use apps yet (connectors CODEX_NO_APPS): no apps to list or suggest (CP-07).
    ...(apps ? [`2. **Your apps**: ${appsLine(input)}`] : []),
    `${apps ? 3 : 2}. **2–3 short questions** whose answers would most improve your work, for example about ${topics.join("; ")}. Prefer ones that fill the blanks in USER.md.`,
    tool
      ? `   Ask them with your ${tool} tool, in one call: a short header and 2–4 options each, so your owner can pick one or type their own answer. Don't also write them out in your reply.`
      : "   Ask them as a short numbered list at the end of your reply.",
    "",
    'When your owner answers, record it: facts about them in USER.md, how they want the work done in MEMORY.md. Then say in one line what you noted, in plain words and without file names ("Noted: short updates, weekdays 9–5.").',
    "",
    `Keep what comes before your questions under ${INTRO_WORDS_BEFORE_QUESTIONS} words, and don't start any other work yet.`,
  ].join("\n");
}

/** BotState.intro for a new Bot: pending (sent when the owner first opens the chat) or skipped. */
export function initialIntro(enabled: boolean, now: string): NonNullable<BotState["intro"]> {
  return enabled ? { status: "pending" } : { status: "skipped", at: now };
}
