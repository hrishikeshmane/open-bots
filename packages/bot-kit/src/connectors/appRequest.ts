/**
 * App requests (docs/hld/connect-from-chat.md, research 18 item 6): a Bot that needs an app it
 * can't use ends its reply with a fenced block, which the chat shows as a card. The card opens the
 * owner's own grant editor for that app; the block grants nothing, ever.
 *
 *     ```openbots-app
 *     {"app": "gmail", "why": "To read your unread mail and summarize it.", "access": ["read"]}
 *     ```
 *
 * Strict: exactly `app` (an app slug), `why` (plain text, at most MAX_WHY characters) and optional
 * `access` (a subset of read, write, send, delete: never money). The card's state comes from what
 * bot-web knows (`appRequestState`), not from the block.
 *
 *   splitAppRequests(text, { streaming })   the reply without its blocks, and the blocks in order
 *   parseAppRequest(json)                   one block checked
 *   appRequestState(input)                  what the card says and offers, from the facts
 */
import { findHiddenChars, stripHiddenChars } from "../bots/hidden.ts";
import { connectorApp } from "../chat/connectors.ts";
import { APP_REQUEST_FENCE, MAX_APP_REQUESTS_PER_REPLY, splitAppRequests } from "../chat/fenced.ts";
import type { CatalogApp, ToolClassName } from "../control/index.ts";
import { appAttention } from "./attention.ts";
import type { GrantCeiling, GrantDraft } from "./index.ts";

export { APP_REQUEST_FENCE, MAX_APP_REQUESTS_PER_REPLY, splitAppRequests };
export const MAX_WHY = 300;
const MAX_BLOCK_CHARS = 2_000;
const APP_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** The block's words for what an app may do, and the classes they are (money is never one). */
export const ACCESS_CLASSES: Readonly<Record<string, ToolClassName>> = Object.freeze({ read: "read", write: "write", send: "outbound", delete: "destructive" });
const CLASS_WORD: Readonly<Partial<Record<ToolClassName, string>>> = { read: "read", write: "write", outbound: "send", destructive: "delete" };
const ORDER: ReadonlyArray<ToolClassName> = ["read", "write", "outbound", "destructive"];

export interface AppRequest {
  /** The app's slug as the Bot wrote it (lowercase). */
  readonly app: string;
  /** The Bot's reason, shown as its own words. */
  readonly why: string;
  /** What it says it needs; read when it says nothing. Shown, never applied. */
  readonly access: ReadonlyArray<ToolClassName>;
}

export type AppRequestParse = { readonly ok: true; readonly request: AppRequest } | { readonly ok: false; readonly reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (reason: string): AppRequestParse => ({ ok: false, reason });
const snake = (slug: string) => slug.replace(/[^a-z0-9]+/gi, "_").toLowerCase();


/** One block's JSON (null: it wasn't closed), checked. */
export function parseAppRequest(json: string | null): AppRequestParse {
  if (json === null) return fail("It wasn't closed.");
  if (json.length > MAX_BLOCK_CHARS) return fail("It is too long.");
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return fail("It isn't valid JSON.");
  }
  if (!isRecord(value)) return fail("It isn't a JSON object.");
  const extra = Object.keys(value).filter((key) => !["app", "why", "access"].includes(key));
  // The extra names are the Bot's words: counted, never repeated.
  if (extra.length > 0) return fail(`It has ${extra.length === 1 ? "a field" : `${extra.length} fields`} an app request can't have (only app, why and access).`);
  if (typeof value.app !== "string" || !APP_SLUG.test(value.app.trim().toLowerCase())) return fail("Its app isn't an app name like \"gmail\".");
  if (typeof value.why !== "string" || value.why.trim() === "") return fail("It needs a reason (why), as text.");
  if (findHiddenChars(value.why).length > 0 || findHiddenChars(value.app).length > 0) return fail("It has invisible characters.");
  const why = value.why.trim().replace(/\s+/g, " ");
  if (why.length > MAX_WHY) return fail(`Its reason is longer than ${MAX_WHY} characters.`);
  let access: ReadonlyArray<ToolClassName> = ["read"];
  if (value.access !== undefined) {
    if (!Array.isArray(value.access) || value.access.length === 0 || value.access.length > 4) return fail('Its access must be a list of "read", "write", "send" or "delete".');
    const classes = new Set<ToolClassName>(["read"]);
    for (const word of value.access) {
      if (typeof word !== "string" || !(word in ACCESS_CLASSES)) return fail('Its access must be a list of "read", "write", "send" or "delete" (never money).');
      classes.add(ACCESS_CLASSES[word]!);
    }
    access = ORDER.filter((cls) => classes.has(cls));
  }
  return { ok: true, request: { app: value.app.trim().toLowerCase(), why, access } };
}

/** "read", "read and send", "read, write and send". */
export function accessList(classes: ReadonlyArray<ToolClassName>): string {
  const words = ORDER.filter((cls) => classes.includes(cls)).map((cls) => CLASS_WORD[cls]!);
  return words.length <= 1 ? (words[0] ?? "read") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** The catalog's app for a slug the Bot wrote (Executor's slug, matched in snake case), or null. */
export function catalogAppFor(apps: ReadonlyArray<CatalogApp> | null | undefined, slug: string): CatalogApp | null {
  const want = snake(slug);
  return (apps ?? []).find((app) => snake(app.slug) === want) ?? null;
}

/** What an app card can say and offer. `label`: the app's name, for the copy. */
export type AppRequestState =
  /** Not a Claude Bot, or no provider yet: apps can't be given here (`connectorSupport`'s reason). */
  | { readonly kind: "unsupported"; readonly label: string; readonly line: string }
  /** No launcher control, or Executor isn't set up: the Connect apps page. */
  | { readonly kind: "no-executor"; readonly label: string; readonly line: string }
  /** Executor doesn't have it (or never gives it to Bots). `unknown`: no app by that name at all (`label` is then the Bot's word). */
  | { readonly kind: "unavailable"; readonly label: string; readonly line: string; readonly addInExecutor: boolean; readonly unknown?: boolean }
  /** An imported Bot whose spec didn't ask for it. */
  | { readonly kind: "above-ceiling"; readonly label: string; readonly line: string }
  /** Signed in once, now it needs signing in again (or a pinned account went): Reconnect. */
  | { readonly kind: "reconnect"; readonly label: string; readonly line: string; readonly app: CatalogApp }
  /**
   * The grant doesn't cover what it asked for (or there is none): the editor. `missing`: what it
   * asked for and lacks; `notes`: what the editor will refuse (the sandbox, the ceiling).
   */
  | { readonly kind: "grant"; readonly label: string; readonly line: string; readonly app: CatalogApp; readonly missing: ReadonlyArray<ToolClassName>; /** What it has already. */ readonly classes: ReadonlyArray<ToolClassName>; readonly notes: ReadonlyArray<string>; readonly signedIn: boolean }
  /** Granted, but nobody has signed in to the app yet: Sign in. */
  | { readonly kind: "sign-in"; readonly label: string; readonly line: string; readonly app: CatalogApp }
  /** It has what it asked for: Continue. */
  | { readonly kind: "granted"; readonly label: string; readonly line: string; readonly app: CatalogApp; readonly classes: ReadonlyArray<ToolClassName> };

export function appRequestState(input: {
  readonly request: Pick<AppRequest, "app" | "access">;
  readonly botName: string;
  /** bot-kit `connectorSupport` for the Bot's provider. */
  readonly support: { readonly ok: true } | { readonly ok: false; readonly reason: string };
  /** Executor set up (and this browser has launcher control). */
  readonly executor: boolean;
  readonly apps: ReadonlyArray<CatalogApp> | null;
  /** The Bot's saved grant (bot-kit `draftFromAllowlist`). */
  readonly saved: ReadonlyArray<GrantDraft>;
  readonly ceiling: GrantCeiling;
  /** Acting classes may be turned on (the sandbox, or the explicit opt-in). */
  readonly canAct: boolean;
}): AppRequestState {
  const app = catalogAppFor(input.apps, input.request.app);
  const label = app?.name ?? connectorApp(input.request.app).label;
  if (!input.support.ok) return { kind: "unsupported", label, line: input.support.reason };
  if (!input.executor) return { kind: "no-executor", label, line: `When apps are ready, connect ${label} and give it to ${input.botName}.` };
  if (app === null) {
    return {
      kind: "unavailable",
      label: input.request.app,
      line: `No app called “${input.request.app}” is set up here. If it's one you use, add it on Connect apps, then ask ${input.botName} again; otherwise there's nothing to do.`,
      addInExecutor: true,
      unknown: true,
    };
  }
  if (app.state === "blocked") return { kind: "unavailable", label, line: `${label} is never given to Bots.`, addInExecutor: false };
  if (app.state === "not_installed" || (app.state === "unhealthy" && app.reason === "AppNotDeployed")) {
    return { kind: "unavailable", label, line: `${label} isn't added yet: add it on Connect apps first.`, addInExecutor: true };
  }
  const allowed = input.ceiling.enforced ? (input.ceiling.byApp.get(app.slug)?.classes ?? null) : null;
  if (input.ceiling.enforced && allowed === null) return { kind: "above-ceiling", label, line: `${input.botName} is an imported Bot that didn't ask for ${label}, so it can't have it.` };
  const draft = input.saved.find((entry) => snake(entry.slug) === snake(app.slug)) ?? null;
  const attention = app.state === "connected" || app.state === "not_connected" ? null : appAttention(app);
  const missing = input.request.access.filter((cls) => draft === null || !draft.classes.includes(cls));
  if (missing.length > 0) {
    const notes: Array<string> = [];
    const acting = missing.filter((cls) => cls !== "read");
    if (allowed !== null) {
      const beyond = acting.filter((cls) => !allowed.includes(cls));
      if (beyond.length > 0) notes.push(`As an imported Bot it can have at most ${accessList(allowed)} in ${label}.`);
    }
    if (!input.canAct && acting.length > 0) notes.push(`${capitalize(accessList(acting))} needs the sandbox on this computer: you can give read now.`);
    const line = draft === null ? `${input.botName} has no access to ${label}.` : `${input.botName} can ${accessList(draft.classes)} in ${label}, not ${accessList(missing)}.`;
    return { kind: "grant", label, line, app, missing, classes: draft?.classes ?? [], notes, signedIn: app.state === "connected" };
  }
  if (app.state === "not_connected") return { kind: "sign-in", label, line: `${input.botName} may use ${label}, but nobody has signed in to it yet.`, app };
  if (attention?.action === "reconnect") return { kind: "reconnect", label, line: app.reason === "account_mismatch" ? `${attention.line}.` : `${label}'s sign-in expired. Sign in again and ${input.botName} can use it.`, app };
  if (attention !== null) return { kind: "unavailable", label, line: `${label} is unavailable right now: try again later.`, addInExecutor: false };
  return { kind: "granted", label, line: `${input.botName} can ${accessList(draft!.classes)} in ${label}.`, app, classes: draft!.classes };
}

/**
 * A failed connector call gets a card under it when there is something to do about its app (QA
 * Q-27a: the Bot says "Reconnect it", so the chat must offer a way): sign in (again), start apps,
 * or add the app on Connect apps. Not when the app works (the call failed for another reason),
 * the Bot has no grant for it (taken away on purpose), or it can never be given here.
 */
export function failedCallNeedsCard(state: AppRequestState): boolean {
  switch (state.kind) {
    case "reconnect":
    case "sign-in":
    case "no-executor":
      return true;
    case "unavailable":
      return state.addInExecutor;
    default:
      return false;
  }
}

/** The card's title under a failed call, by what is wrong with its app. `label`: the app's name. */
export function failedCallTitle(state: AppRequestState, label: string): string {
  switch (state.kind) {
    case "sign-in":
      return `${label} isn't signed in`;
    case "no-executor":
      return `${label} didn't answer`;
    case "unavailable":
      return `${label} isn't set up here`;
    default:
      return `${label} needs signing in again`;
  }
}

const capitalize = (text: string) => (text ? `${text[0]!.toUpperCase()}${text.slice(1)}` : text);

/** The message Continue sends: plain, from the owner, saying what changed. */
export function continueMessage(label: string, classes: ReadonlyArray<ToolClassName>): string {
  return `I gave you access to ${plainAppName(label)} (${accessList(classes)}). Please go on.`;
}

/** An app's name as a message may carry it: hidden and control characters out, one line, 60 characters at most. */
export function plainAppName(name: string): string {
  const clean = stripHiddenChars(name).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  return (chars.length > 60 ? `${chars.slice(0, 59).join("")}…` : clean) || "the app";
}
