import { describe, expect, it } from "vite-plus/test";

import { apiFailure, failureAction, failureWords, fallbackCause, modelUnavailable, providerErrorReply, retryCanHelp, signInName, signInProblem } from "./providerErrors.ts";

describe("provider errors as text", () => {
  it("knows a model this account can't use, from each provider's wording", () => {
    for (const text of [
      // Bedrock (fresh-install QA FI-02), as Claude records it.
      "API Error (claude-haiku-4-5): 400 The provided model identifier is invalid..",
      'API Error: 403 {"message":"You don\'t have access to the model with the specified model ID."}',
      // Claude Code's sentence for a 404, and the Anthropic API's body.
      "There's an issue with the selected model (claude-nope). It may not exist or you may not have access to it.",
      'API Error: 404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-nope"}}',
      // OpenAI / Codex.
      "unexpected status 404 Not Found: model_not_found",
      "The model `gpt-6-nope` does not exist or you do not have access to it.",
    ]) {
      expect(modelUnavailable(text), text).toBe(true);
    }
    for (const text of ["API Error: 500 Internal server error", "Claude gave up after repeated API errors.", "API Error: 529 overloaded", null, undefined, ""]) {
      expect(modelUnavailable(text), String(text)).toBe(false);
    }
    expect(modelUnavailable(null, "unexpected status 404: model_not_found")).toBe(true);
  });

  it("tells Claude's synthetic API-error reply from an answer", () => {
    expect(providerErrorReply("API Error (claude-haiku-4-5): 400 The provided model identifier is invalid..")).toBe(true);
    expect(providerErrorReply("  API Error: 500 Internal server error")).toBe(true);
    expect(providerErrorReply("The API Error page says 500.")).toBe(false);
    expect(providerErrorReply(null)).toBe(false);
  });
});

describe("the server's failure signal (QA-2 B4)", () => {
  it("reads T3's code for a turn Claude ended on a failed API call", () => {
    expect(apiFailure("api_error_404")).toEqual({ status: 404 });
    expect(apiFailure("api_error")).toEqual({ status: null });
    for (const code of ["api_error_4044", "error_during_execution", "sdk_result_error", "prompt_too_long", "API_ERROR_404", "", null, undefined]) expect(apiFailure(code), String(code)).toBeNull();
  });

  it("says whether sending the same message again can succeed", () => {
    const failure = (code: string | null, failureClass = "provider_error", retryable: boolean | null = null) => retryCanHelp({ code, failureClass, retryable });
    expect([400, 404, 413, 422].map((status) => failure(`api_error_${status}`))).toEqual([false, false, false, false]);
    // A sign-in (401, 403) works again once renewed; so do a timeout, a conflict, a rate limit and a 5xx.
    expect([401, 403, 408, 409, 429, 500, 502, 529].map((status) => failure(`api_error_${status}`))).toEqual([true, true, true, true, true, true, true, true]);
    expect([failure("api_error"), failure(null), failure("error_during_execution"), failure(null, "transport_error")]).toEqual([true, true, true, true]);
    expect([failure("prompt_too_long"), failure("image_error"), failure("budget_exhausted")]).toEqual([false, false, false]);
    expect([failure("api_error_500", "usage_limit"), failure("api_error_500", "provider_error", false), failure("api_error_400", "provider_error", true)]).toEqual([false, false, true]);
  });

  it("tells a sign-in refusal (401, 403) and who to sign in to", () => {
    expect([signInProblem("api_error_401"), signInProblem("api_error_403"), signInProblem("api_error_400"), signInProblem("api_error"), signInProblem(null)]).toEqual([true, true, false, false, false]);
    expect(signInName({ authType: "bedrock", driver: "claudeAgent" })).toBe("Amazon Bedrock");
    expect(signInName({ authType: "vertex", driver: "claudeAgent" })).toBe("Google Vertex AI");
    expect(signInName({ authType: "max", driver: "claudeAgent" })).toBe("Claude");
    expect(signInName({ authType: null, driver: "codex" })).toBe("Codex");
    expect(signInName(null)).toBe("your provider");
  });
});

describe("failureAction: the one thing a failed reply asks for (chat-feel item 3)", () => {
  const failure = (extra: Partial<Parameters<typeof failureAction>[0]> = {}) => failureAction({ failureClass: "provider_error", code: null, message: "Provider turn failed.", retryable: null, ...extra });

  it("a model this account can't use: switch model, before the 403 that refuses it and before a usage limit", () => {
    expect(failure({ words: "API Error (claude-haiku-4-5): 400 The provided model identifier is invalid.." })).toBe("switch-model");
    expect(failure({ code: "api_error_403", message: 'API Error: 403 {"message":"You don\'t have access to the model with the specified model ID."}' })).toBe("switch-model");
    expect(failure({ code: "api_error_404" })).toBe("switch-model");
    expect(failure({ failureClass: "usage_limit", message: "model_not_found" })).toBe("switch-model");
  });

  it("a usage or plan limit: see usage, never a retry", () => {
    expect(failure({ failureClass: "usage_limit", retryable: true })).toBe("see-usage");
    expect(failure({ code: "api_error_429" })).toBe("see-usage");
    for (const message of ["Claude AI usage limit reached. Your limit resets at 3pm.", "You've hit your usage limit.", "Weekly limit reached", "rate_limit_error", "Your credit balance is too low to access the Anthropic API."]) {
      expect(failure({ message }), message).toBe("see-usage");
    }
    // A limit beats a sign-in's code: the same message meets the limit after signing in.
    expect(failure({ code: "api_error_401", message: "usage limit reached" })).toBe("see-usage");
  });

  it("a sign-in that ended: sign in, from the API's status, ACP's auth_required, or the words", () => {
    for (const code of ["api_error_401", "api_error_403", "-32000"]) expect(failure({ code }), code).toBe("sign-in");
    for (const message of ["Claude could not authenticate. For subscription login, run `claude auth login` …", "Authentication required", "Invalid API key · Please run /login", "OAuth token has expired."]) {
      expect(failure({ message }), message).toBe("sign-in");
    }
  });

  it("a failure T3 classed as the network's is never a sign-in for its words; its code still is", () => {
    for (const message of ["Connection reset: the gateway answered \"You are not signed in\".", "Authentication required by the proxy page"]) {
      expect(failure({ failureClass: "transport_error", message }), message).toBe("check-connection");
    }
    expect(failure({ failureClass: "transport_error", code: "api_error_401" })).toBe("sign-in");
  });

  it("the provider couldn't be reached: check the connection, before a plain retry", () => {
    expect(failure({ failureClass: "transport_error" })).toBe("check-connection");
    for (const words of ["API Error: Connection error.", "fetch failed", "getaddrinfo ENOTFOUND api.anthropic.com", "connect ECONNREFUSED 127.0.0.1:443", "socket hang up"]) {
      expect(failure({ code: "api_error", words }), words).toBe("check-connection");
    }
  });

  it("anything else a retry can get past is Try again; a refusal the same message meets again offers nothing", () => {
    for (const code of [null, "api_error_500", "api_error_529", "api_error_408", "-32603"]) expect(failure({ code }), String(code)).toBe("retry");
    expect(failure({ message: "Claude API is overloaded (529). Try again shortly." })).toBe("retry");
    for (const code of ["api_error_400", "api_error_422", "prompt_too_long", "budget_exhausted"]) expect(failure({ code }), code).toBeNull();
    expect(failure({ retryable: false })).toBeNull();
  });
});

describe("failureWords: one plain sentence per action", () => {
  const words = { provider: "Claude", resetsAt: null, retries: "", stillRetrying: false };
  it("says what to do, and when a limit resets if that is known", () => {
    expect(failureWords("sign-in", words)).toEqual({ title: "Sign in again", message: "Sign in to Claude again, then try again." });
    expect(failureWords("sign-in", { ...words, stillRetrying: true }).message).toBe("Sign in to Claude again. It keeps retrying until you do or press Stop.");
    expect(failureWords("see-usage", { ...words, resetsAt: "Thu 9:00 AM" })).toEqual({ title: "Usage limit reached", message: "Your plan's limit is used up until Thu 9:00 AM." });
    expect(failureWords("see-usage", words).message).toBe("Your plan's limit is used up for now. Your usage shows when it resets.");
    expect(failureWords("check-connection", words).title).toBe("Couldn't reach Claude");
    expect(failureWords("retry", { ...words, retries: " after 5/5 retries" }).title).toBe("Something went wrong after 5/5 retries");
    for (const action of ["sign-in", "switch-model", "see-usage", "check-connection", "retry"] as const) expect(failureWords(action, words).message, action).toMatch(/^[A-Z][^\n]*\.$/);
  });
});

describe("failureAction: T3's own refusals", () => {
  it("a failed sign-in command or an empty compaction keeps its own words, nothing to press", () => {
    for (const failureClass of ["permission_error", "validation_error"]) expect(failureAction({ failureClass, code: null, message: "Start a conversation before compacting this thread.", retryable: null }), failureClass).toBeNull();
  });
});

describe("fallbackCause: named classes only (fallback-probe, D128)", () => {
  const acp = (message: string, code = "-32603") => ({ failureClass: "provider_error", code, message, retryable: null });

  it("reads the probe's causes as T3 recorded them on the fake agent", () => {
    // docs/design/fallback.md "Measured on the fake agent": the code and message of each /fail cause.
    expect(fallbackCause(acp("Claude AI usage limit reached."))).toBe("usage-limit");
    expect(fallbackCause(acp("API Error: Connection error."))).toBe("network");
    expect(fallbackCause(acp("Authentication required", "-32000"))).toBe("signed-out");
    expect(fallbackCause(acp("API Error (claude-haiku-4-5): 400 The provided model identifier is invalid."))).toBeNull();
    // The failure nobody named: the card still offers Try again, the fallback never switches.
    expect(failureAction(acp("Fake agent: scripted failure"))).toBe("retry");
    expect(fallbackCause(acp("Fake agent: scripted failure"))).toBeNull();
  });

  it("never switches on an unnamed failure, even one T3 marks retryable", () => {
    expect(fallbackCause({ failureClass: "provider_error", code: null, message: "Provider turn failed.", retryable: true })).toBeNull();
    expect(fallbackCause({ failureClass: "unknown", code: null, message: "Something broke", retryable: null })).toBeNull();
    // A plain 500 is the catch-all: the same message may meet it on every model.
    expect(fallbackCause({ failureClass: "provider_error", code: "api_error_500", message: "Internal server error", retryable: true })).toBeNull();
    expect(fallbackCause({ failureClass: "provider_error", code: "api_error", message: "Provider turn failed.", retryable: null, words: "API Error: 500 {\"type\":\"error\",\"error\":{\"type\":\"api_error\"}}" })).toBeNull();
  });

  it("never switches on a refusal the same message meets again", () => {
    for (const code of ["prompt_too_long", "image_error", "budget_exhausted"]) expect(fallbackCause({ failureClass: "provider_error", code, message: "Provider turn failed.", retryable: null }), code).toBeNull();
    expect(fallbackCause({ failureClass: "provider_error", code: "api_error_400", message: "invalid_request_error", retryable: false })).toBeNull();
    expect(fallbackCause({ failureClass: "provider_error", code: "api_error_404", message: "Provider turn failed.", retryable: null })).toBeNull();
    for (const failureClass of ["permission_error", "validation_error"]) expect(fallbackCause({ failureClass, code: null, message: "Connection refused while compacting", retryable: null }), failureClass).toBeNull();
    // A model this account can't use, even on a 403 or with "overloaded" nearby.
    expect(fallbackCause({ failureClass: "provider_error", code: "api_error_403", message: "You don't have access to the model with the specified model ID.", retryable: null })).toBeNull();
  });

  it("names a usage or rate limit, from its class, a 429 or its words", () => {
    expect(fallbackCause({ failureClass: "usage_limit", code: null, message: "Limit reached", retryable: false })).toBe("usage-limit");
    expect(fallbackCause({ failureClass: "provider_error", code: "api_error_429", message: "Provider turn failed.", retryable: true })).toBe("usage-limit");
    expect(fallbackCause(acp("You've hit your limit · resets 3:40pm"))).toBe("usage-limit");
  });

  it("names a sign-out", () => {
    expect(fallbackCause({ failureClass: "provider_error", code: "api_error_401", message: "Provider turn failed.", retryable: null })).toBe("signed-out");
    expect(fallbackCause(acp("Claude could not authenticate. For subscription login, run `claude auth login`."))).toBe("signed-out");
  });

  it("names an overload from its status or the provider's words", () => {
    for (const status of [502, 503, 504, 529]) expect(fallbackCause({ failureClass: "provider_error", code: `api_error_${status}`, message: "Provider turn failed.", retryable: true }), String(status)).toBe("overloaded");
    expect(fallbackCause(acp('API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'))).toBe("overloaded");
    expect(fallbackCause(acp("API Error (claude-sonnet-5-5): 503 upstream unavailable"))).toBe("overloaded");
    expect(fallbackCause(acp("503 Service Unavailable"))).toBe("overloaded");
    // A number in other words is not a status.
    expect(fallbackCause(acp("Failed to parse line 503 of the tool output"))).toBeNull();
  });

  it("names the network", () => {
    expect(fallbackCause({ failureClass: "transport_error", code: null, message: "Provider turn failed.", retryable: null })).toBe("network");
    expect(fallbackCause(acp("fetch failed: getaddrinfo ENOTFOUND api.anthropic.com"))).toBe("network");
  });
});

describe("fallbackCause: when the API answered with a status, the status decides (coordinator review)", () => {
  const api = (status: number, message: string) => ({ failureClass: "provider_error", code: `api_error_${status}`, message, retryable: null });

  it("never switches on a 4xx the same message meets again, whatever words it carries", () => {
    expect(fallbackCause(api(400, 'invalid_request_error: messages.3: the text "rate limit exceeded" is not allowed'))).toBeNull();
    expect(fallbackCause(api(400, "invalid_request_error: tool name 'service_unavailable' is not valid"))).toBeNull();
    expect(fallbackCause(api(422, "tool result: connection refused"))).toBeNull();
    // The same, when the status is only in Claude Code's own words.
    expect(fallbackCause({ failureClass: "provider_error", code: "-32603", message: 'API Error: 400 {"error":{"type":"invalid_request_error","message":"the text \\"rate limit exceeded\\""}}', retryable: null })).toBeNull();
  });

  it("names what each status names", () => {
    expect(fallbackCause(api(429, "Too many requests"))).toBe("usage-limit");
    expect(fallbackCause(api(401, "invalid x-api-key"))).toBe("signed-out");
    expect(fallbackCause(api(403, "Forbidden"))).toBe("signed-out");
    for (const status of [502, 503, 504, 529]) expect(fallbackCause(api(status, "whatever")), String(status)).toBe("overloaded");
    expect(fallbackCause(api(500, "Internal server error: overloaded"))).toBeNull();
  });

  it("keeps the one 400 that is a plan limit: the Anthropic API's credit balance is too low", () => {
    expect(fallbackCause(api(400, "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."))).toBe("usage-limit");
    expect(fallbackCause({ failureClass: "provider_error", code: "-32603", message: "API Error: 400 Your credit balance is too low to access the Anthropic API.", retryable: null })).toBe("usage-limit");
  });

  it("with no status, reads only the provider's own shapes, never a file or a database", () => {
    const acp = (message: string) => ({ failureClass: "provider_error", code: "-32603", message, retryable: null });
    expect(fallbackCause(acp("ENOENT: no such file overloaded.txt"))).toBeNull();
    expect(fallbackCause(acp("psql: could not authenticate to the database"))).toBeNull();
    expect(fallbackCause(acp("Claude could not authenticate. For subscription login, run `claude auth login`."))).toBe("signed-out");
    expect(fallbackCause(acp("Overloaded"))).toBe("overloaded");
    // A question about a limit in a tool's words still reads as one: only "did no work" stops it (fallback planFallback).
    expect(fallbackCause(acp('Tool failed: user asked "why did I hit my usage limit?"'))).toBe("usage-limit");
  });
});
