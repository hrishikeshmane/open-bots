/**
 * What a provider says when a turn fails before the model ran, as text (T3 keeps no structured
 * reason: Claude's `model_not_found` reaches it only as the reply text and a generic failure).
 *
 *   providerErrorReply  Claude's synthetic reply for an API error ("API Error (…): 400 …"): the
 *                       raw error, which the feed folds into the run's error card instead of
 *                       showing it as the Bot's own words (fresh-install QA FI-12)
 *   modelUnavailable    the error says the model doesn't exist or isn't offered to this account
 *                       (Bedrock's "The provided model identifier is invalid", the Anthropic API's
 *                       `not_found_error` for a model, OpenAI's `model_not_found`…): the card
 *                       says "This model isn't available on your account" and offers a switch (FI-02)
 *   apiFailure          T3's code for a turn Claude ended on a failed API call (`api_error`,
 *                       `api_error_<status>`): Claude wrote the failure as the turn's last message,
 *                       so in that failed run it is the provider's words, not the Bot's (QA-2 B4)
 *   retryCanHelp        whether sending the same message again can succeed (QA-2 B4)
 *   signInProblem       a 401 or 403: the provider's sign-in expired or was refused (an expired
 *                       Bedrock token is a 403, Anthropic's a 401): after signing in, a retry works
 *   signInName          who to sign in to again, from the provider's login (Amazon Bedrock, Claude…)
 *   failureAction       the one thing a failed reply's card asks for (sign in, switch model, see
 *                       usage, check the connection, try again), from one ordered table
 *   failureWords        the card's title and its one sentence for that action
 *   fallbackCause       why another model may answer a failed turn: named classes only (a usage
 *                       or rate limit, a sign-out, an overload, the network), never an unnamed
 *                       failure (docs/design/fallback.md, D128)
 *   RESTART_CUT_WORDS   the same card's words for a reply a server restart cut (no provider
 *                       failed: the feed reads T3's recovery note; its action is Try again)
 *
 * Pure.
 */

/** Claude Code's own wording for a failed API call, as the assistant message it records. */
const API_ERROR_REPLY = /^\s*API Error\b/;

const MODEL_UNAVAILABLE: ReadonlyArray<RegExp> = [
  // Bedrock: an inference profile or model id this account can't call (ValidationException).
  /\bprovided model identifier is invalid\b/i,
  // Bedrock: access to the model was never granted (AccessDeniedException).
  /\bdon't have access to the model\b/i,
  // Claude Code's own sentence for a 404 on the model.
  /\bissue with the selected model\b/i,
  // The Anthropic API: `{"type":"not_found_error","message":"model: claude-…"}`.
  /\bnot_found_error\b[^\n]*\bmodel\b/i,
  // OpenAI / Codex, and Claude's SDK error kind.
  /\bmodel_not_found\b/i,
  /\bmodel [`'"]?[\w.:/[\]-]+[`'"]? does not exist\b/i,
];

/** Claude's synthetic reply for a failed API call (the raw error), or false for a real answer. */
export function providerErrorReply(text: string | null | undefined): boolean {
  return typeof text === "string" && API_ERROR_REPLY.test(text);
}

/** Whether a provider's error says the model isn't available to this account here. */
export function modelUnavailable(...texts: ReadonlyArray<string | null | undefined>): boolean {
  return texts.some((text) => typeof text === "string" && MODEL_UNAVAILABLE.some((pattern) => pattern.test(text)));
}

/**
 * T3's code for a turn Claude ended on a failed API call: the terminal reason `api_error`, or
 * `api_error_<status>` when the API answered (T3's Claude adapter). Claude records such a failure
 * as the turn's last assistant message (its own sentence for a 404, "API Error (…): …" otherwise).
 * Null for any other code.
 */
export function apiFailure(code: string | null | undefined): { readonly status: number | null } | null {
  const match = typeof code === "string" ? /^api_error(?:_(\d{3}))?$/.exec(code) : null;
  return match === null ? null : { status: match[1] === undefined ? null : Number(match[1]) };
}

/** A 4xx a retry can get past: a timeout, a conflict, a rate limit; and a sign-in, once renewed. */
const RETRYABLE_CLIENT_ERRORS = new Set([401, 403, 408, 409, 429]);

/**
 * A failed API call the provider refused for its sign-in (QA-2 B4 review): a 401 (Anthropic's
 * expired login) or a 403 (an expired Bedrock token). A 403 for a model the account can't use says
 * so in its text, which `modelUnavailable` reads first.
 */
export function signInProblem(code: string | null | undefined): boolean {
  const status = apiFailure(code)?.status ?? null;
  return status === 401 || status === 403;
}

/**
 * The server's own "signed out" error (T3's `claudeSignedOutMessage`: "Claude could not
 * authenticate. For subscription login, run `claude auth login` …"). It names Claude's
 * subscription login whatever the Bots sign in with, so nothing shows it as it is: a Bedrock or
 * Vertex sign-in has no `claude auth login` (QA v0.4 bug 11).
 */
export function signedOutMessage(message: string | null | undefined): boolean {
  return typeof message === "string" && /\bcould not authenticate\b|`?claude auth login`?/i.test(message);
}

/**
 * A retry that is still going on a sign-in refusal (a 401 or 403; never a model this account
 * can't use): Claude retries those ten times over about four minutes, which can't help until the
 * person signs in, so the chat says "Sign in again" at the first one.
 */
export function liveSignInRetry(item: { readonly code: string | null; readonly message?: string | null; readonly retry?: unknown }, live: boolean): boolean {
  return live && item.retry != null && signInProblem(item.code) && !modelUnavailable(null, item.message ?? null);
}

/** Who a person signs in to again, from the provider's login (T3's `authType`) and driver. */
export function signInName(provider: { readonly authType?: string | null; readonly driver?: string | null } | null | undefined): string {
  if (provider?.authType === "bedrock") return "Amazon Bedrock";
  if (provider?.authType === "vertex") return "Google Vertex AI";
  if (provider?.driver === "codex") return "Codex";
  return provider?.driver === "claudeAgent" ? "Claude" : "your provider";
}
/** Claude's terminal reasons (T3's code when no API status came) that the same message meets again. */
const SAME_AGAIN = new Set(["prompt_too_long", "image_error", "budget_exhausted"]);

/**
 * Whether sending the same message again can succeed, from the failure T3 recorded (QA-2 B4): never
 * after a usage limit (the card says when it resets) or what T3 marks not retryable; always when T3
 * marks it retryable; never after an API refusal a retry meets again (a 4xx but a sign-in, a
 * timeout, a conflict or a rate limit: a malformed request, a model that isn't there), a prompt or
 * image Claude can't take, or a spent budget; otherwise yes (a 5xx, an overload, the network, a
 * sign-in once renewed).
 */
export function retryCanHelp(failure: { readonly failureClass: string; readonly code: string | null; readonly retryable: boolean | null }): boolean {
  if (failure.failureClass === "usage_limit" || failure.retryable === false) return false;
  if (failure.retryable === true) return true;
  const status = apiFailure(failure.code)?.status ?? null;
  if (status !== null && status >= 400 && status < 500 && !RETRYABLE_CLIENT_ERRORS.has(status)) return false;
  return failure.code === null || !SAME_AGAIN.has(failure.code);
}

/**
 * The one thing a failed reply's card asks the person to do (chat-feel item 3):
 *   sign-in           the provider's sign-in expired or was refused
 *   switch-model      the model isn't offered to this account here
 *   see-usage         a usage or plan limit: the plan's page says how much is left and when it resets
 *   check-connection  the provider couldn't be reached (the network, a dropped connection)
 *   retry             sending the same message again can succeed
 * Null when none of them helps (an API refusal the same message meets again): the card only says why.
 */
export type FailureAction = "sign-in" | "switch-model" | "see-usage" | "check-connection" | "retry";

/** A failed turn as T3 recorded it, plus the provider's own words (Claude's API error reply). */
export interface ProviderFailure {
  readonly failureClass: string;
  readonly code: string | null;
  readonly message: string | null;
  readonly retryable: boolean | null;
  /** The provider's own words for the failure, when they came apart from T3's message. */
  readonly words?: string | null;
}

/** ACP's `auth_required` error code: what an ACP agent answers a prompt with when signed out. */
const ACP_AUTH_REQUIRED = "-32000";

/** A usage or plan limit, in each provider's words (Claude's, Codex's, the Anthropic API's). */
const USAGE_LIMIT = /\busage limit\b|\bhit your (?:usage )?limit\b|\b(?:5-hour|session|daily|weekly|monthly) limit (?:reached|hit)\b|\brate[ _]limit|\bquota\b|\bcredit balance is too low\b|\bout of (?:credits|extra usage)\b/i;

/** A sign-in that ended, in words: the server's own sentence, ACP agents' and the APIs'. */
const SIGNED_OUT = /\bauthentication required\b|\bnot (?:logged|signed) in\b|\bplease run \/login\b|\binvalid (?:x-)?api[ _-]?key\b|\b(?:oauth )?(?:token|credentials?) (?:has |have )?expired\b/i;

/** The provider couldn't be reached: the network, DNS, a connection that dropped or was refused. */
const UNREACHABLE =
  /\bconnection (?:error|refused|reset|dropped|closed|timed out)\b|\bECONN(?:REFUSED|RESET|ABORTED)\b|\bE(?:NOTFOUND|TIMEDOUT|AI_AGAIN|NETUNREACH|HOSTUNREACH)\b|\bgetaddrinfo\b|\bfetch failed\b|\bnetwork (?:error|is unreachable)\b|\bsocket hang up\b|\bunable to connect\b|\bcould not resolve host\b/i;

/** Failure classes T3 words itself, with the next step in them. */
const OWN_WORDS = new Set(["permission_error", "validation_error"]);

const said = (failure: ProviderFailure, pattern: RegExp) => [failure.words, failure.message].some((text) => typeof text === "string" && pattern.test(text));
const statusOf = (failure: ProviderFailure) => apiFailure(failure.code)?.status ?? null;

/**
 * Which action each failure asks for, first match wins: a model this account can't use comes before
 * a sign-in (Bedrock refuses such a model with a 403), a usage limit before a sign-in and a retry
 * (the same message meets the same limit), the network before a plain retry.
 */
const FAILURE_ACTIONS: ReadonlyArray<{ readonly action: FailureAction | null; readonly when: (failure: ProviderFailure) => boolean }> = [
  { action: "switch-model", when: (failure) => modelUnavailable(failure.words, failure.message) || statusOf(failure) === 404 },
  { action: "see-usage", when: (failure) => failure.failureClass === "usage_limit" || statusOf(failure) === 429 || said(failure, USAGE_LIMIT) },
  // By its code first; by its words only when T3 did not class it as the network's (a dropped
  // connection's message can quote a page that says "not signed in").
  { action: "sign-in", when: (failure) => signInProblem(failure.code) || failure.code === ACP_AUTH_REQUIRED || (failure.failureClass !== "transport_error" && (signedOutMessage(failure.message) || said(failure, SIGNED_OUT))) },
  { action: "check-connection", when: (failure) => failure.failureClass === "transport_error" || said(failure, UNREACHABLE) },
  // T3's own refusals (a sign-in command that failed, a compaction with nothing to compact) say
  // what to do in their own words: nothing to press.
  { action: null, when: (failure) => OWN_WORDS.has(failure.failureClass) },
  { action: "retry", when: retryCanHelp },
];

/** The one action a failed turn's card offers, or null when none helps. Pure. */
export function failureAction(failure: ProviderFailure): FailureAction | null {
  return FAILURE_ACTIONS.find((entry) => entry.when(failure))?.action ?? null;
}

/**
 * Why a failed turn may be answered by another model (docs/design/fallback.md):
 *   usage-limit  a usage, plan or rate limit (a 429): this sign-in's limit, not the message's
 *   signed-out   the provider's sign-in ended or was refused (a 401, ACP's auth_required)
 *   overloaded   the provider said it is overloaded or unavailable (a 529, 503, 502, 504)
 *   network      the provider couldn't be reached (T3's transport_error, a dropped connection)
 */
export type FallbackCause = "usage-limit" | "signed-out" | "overloaded" | "network";

/** The provider's own words for an overload, when no status came (never a file name like "overloaded.txt"). */
const OVERLOADED = /\boverloaded(?:_error)?\b(?!\.\w|[\\/-])|\bservice[ _]unavailable\b|\btemporarily unavailable\b/i;
/** The server's own signed-out sentence, exactly (a database's "could not authenticate" is not it). */
const CLAUDE_SIGNED_OUT = /\bClaude could not authenticate\b|`claude auth login`/i;
/** The Anthropic API's one 400 that is a plan limit, not the request: an empty prepaid balance. */
const CREDIT_TOO_LOW = /\bcredit balance is too low\b/i;
/** A status Claude Code wrote at the start of its error ("API Error: 529 {…}", "API Error (model): 400 …"). */
const STATUS_IN_WORDS = /^\s*API Error\b[^:\n]*:\s*(\d{3})\b/;
/** An HTTP status line for a gateway or an overload ("503 Service Unavailable"). */
const STATUS_LINE = /\b(502) Bad Gateway\b|\b(503) Service Unavailable\b|\b(504) Gateway Time-?out\b/i;

/** The HTTP status the API answered with: T3's `api_error_<status>`, else the provider's own words for it. Null when none came. */
function answeredStatus(failure: ProviderFailure): number | null {
  const fromCode = statusOf(failure);
  if (fromCode !== null) return fromCode;
  for (const text of [failure.words, failure.message]) {
    if (typeof text !== "string") continue;
    const match = STATUS_IN_WORDS.exec(text) ?? STATUS_LINE.exec(text);
    const status = match?.slice(1).find((group) => group !== undefined);
    if (status !== undefined) return Number(status);
  }
  return null;
}

/**
 * The cause a status names (coordinator review of D128): the status decides, never words beside it.
 * A 4xx other than these is the request itself, which the same message meets on every model.
 */
function causeOfStatus(status: number, failure: ProviderFailure): FallbackCause | null {
  if (status === 429) return "usage-limit";
  if (status === 401 || status === 403) return "signed-out";
  if (status === 502 || status === 503 || status === 504 || status === 529) return "overloaded";
  if (status === 400 && said(failure, CREDIT_TOO_LOW)) return "usage-limit";
  return null;
}

/**
 * The fallback's classes. Unlike the card's table, nothing here falls through to a "retry": an ACP
 * agent reports every error it doesn't otherwise name as -32603 (fallback-probe), so an unnamed
 * failure can be one the same message meets on every model, and switching on it would walk every
 * candidate and bill each. In order: a refused model, T3's own refusals and the refusals the same
 * message meets again never switch; T3's own usage-limit and transport classes name themselves;
 * when the API answered with a status, the status alone decides (`causeOfStatus`); only with no
 * status (an ACP agent's -32603) do the provider's words decide.
 */
function causeOf(failure: ProviderFailure): FallbackCause | null {
  if (modelUnavailable(failure.words, failure.message)) return null;
  if (OWN_WORDS.has(failure.failureClass) || (failure.code !== null && SAME_AGAIN.has(failure.code))) return null;
  if (failure.failureClass === "usage_limit") return "usage-limit";
  if (failure.failureClass === "transport_error") return "network";
  const status = answeredStatus(failure);
  if (status !== null) return causeOfStatus(status, failure);
  if (said(failure, USAGE_LIMIT)) return "usage-limit";
  if (failure.code === ACP_AUTH_REQUIRED || said(failure, CLAUDE_SIGNED_OUT) || said(failure, SIGNED_OUT)) return "signed-out";
  if (said(failure, OVERLOADED)) return "overloaded";
  if (said(failure, UNREACHABLE)) return "network";
  return null;
}

/**
 * Why another model may answer this failed turn, or null: only a named class, never an unnamed or
 * deterministic failure (T3's `retryable` alone is not a name). Whether the turn did anything
 * first is the caller's (bot-kit fallback `turnDidWork`). Pure.
 */
export function fallbackCause(failure: ProviderFailure): FallbackCause | null {
  return causeOf(failure);
}

/** What a failure card says for its action: a title and one plain sentence. */
export interface FailureWords {
  /** Who the Bot runs on ("Claude", "Amazon Bedrock"), from `signInName`. */
  readonly provider: string;
  /** When the usage limit resets, as the person reads it ("Thu 9:00 AM"), or null when not known. */
  readonly resetsAt: string | null;
  /** " after 5/5 retries", or "". */
  readonly retries: string;
  /** The provider still retries a sign-in refusal on its own (`liveSignInRetry`). */
  readonly stillRetrying: boolean;
}

const FAILURE_SAYS: Readonly<Record<FailureAction, (words: FailureWords) => { readonly title: string; readonly message: string }>> = {
  "sign-in": ({ provider, stillRetrying }) => ({
    title: "Sign in again",
    message: stillRetrying ? `Sign in to ${provider} again. It keeps retrying until you do or press Stop.` : `Sign in to ${provider} again, then try again.`,
  }),
  "switch-model": () => ({ title: "This model isn't available on your account", message: "It couldn't reply on this model: your provider doesn't offer it here. Pick another one." }),
  "see-usage": ({ resetsAt }) => ({
    title: "Usage limit reached",
    message: resetsAt ? `Your plan's limit is used up until ${resetsAt}.` : "Your plan's limit is used up for now. Your usage shows when it resets.",
  }),
  "check-connection": ({ provider }) => ({ title: `Couldn't reach ${provider}`, message: "Check the internet connection of the computer your Bots run on, then try again." }),
  retry: ({ retries }) => ({ title: `Something went wrong${retries}`, message: "It stopped before it finished. Trying again usually works." }),
};

/** The title and the one sentence a failure card shows for `action`. Pure. */
export function failureWords(action: FailureAction, words: FailureWords): { readonly title: string; readonly message: string } {
  return FAILURE_SAYS[action](words);
}

/** The adapter's code for a turn the Bots' gate stopped (gateStop.ts GATE_STOP_CODE; a test compares them). */
export const GATE_STOP_CODE = "bots_settings_missing";
/** Its card's title; the message is the gate's own words, which say what to do. */
export const GATE_STOP_TITLE = "Not started: safety settings missing or changed";

/**
 * A reply a server restart cut short (qa-fresh Q-05): not a provider failure, so not in the table
 * above, but the same card, with Try again on the newest run (bot-kit feed `isServerCutNotice`).
 */
export const RESTART_CUT_WORDS: { readonly title: string; readonly message: string } = Object.freeze({
  title: "Cut short by a restart",
  message: "OpenBots restarted before this reply finished.",
});
