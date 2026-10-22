import { describe, expect, it } from "vite-plus/test";

import { apiFailure, claudeSessionMayBeStale, modelUnavailable, providerErrorReply, retryCanHelp, signInName, signInProblem } from "./providerErrors.ts";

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

describe("claudeSessionMayBeStale (CP-05)", () => {
  const chat = (runs: ReadonlyArray<{ status: string; instanceId?: string | null }>, working = false) => ({ runs, activity: { working } });
  it("asks for the repair when the newest Claude run failed and nothing runs, across a move to Codex and back", () => {
    expect(claudeSessionMayBeStale(chat([{ status: "failed", instanceId: "claude-bots" }]), "claude-bots")).toBe(true);
    expect(claudeSessionMayBeStale(chat([{ status: "failed", instanceId: "claude-bots" }, { status: "completed", instanceId: "codex-bots" }]), "claude-bots")).toBe(true);
    expect(claudeSessionMayBeStale(chat([{ status: "failed", instanceId: "claude-bots" }, { status: "completed", instanceId: "claude-bots" }]), "claude-bots")).toBe(false);
    expect(claudeSessionMayBeStale(chat([{ status: "failed", instanceId: "claude-bots" }], true), "claude-bots")).toBe(false);
    expect(claudeSessionMayBeStale(chat([{ status: "failed", instanceId: "codex-bots" }]), "claude-bots")).toBe(false);
    expect(claudeSessionMayBeStale(chat([]), "claude-bots")).toBe(false);
  });
});
