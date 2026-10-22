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
 * Whether a send to this chat should first ask the launcher to repair its Claude session (control
 * `repairClaudeSession`, CP-05): the newest run on claude-bots failed, and nothing runs now. A run
 * that failed before Claude saved its first prompt leaves T3 resuming a session Claude never made,
 * a move to Codex and back included. Pure.
 */
export function claudeSessionMayBeStale(chat: { readonly runs: ReadonlyArray<{ readonly status: string; readonly instanceId?: string | null }>; readonly activity: { readonly working: boolean } }, claudeInstanceId: string): boolean {
  if (chat.activity.working) return false;
  return chat.runs.findLast((run) => run.instanceId === claudeInstanceId)?.status === "failed";
}
