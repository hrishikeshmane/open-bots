import { describe, expect, it } from "vite-plus/test";

import { normalizeClaudeSetup, type ClaudeSetupState } from "../control/claudeSetup.ts";
import type { ReadinessCheck } from "./reportTypes.ts";
import { connectClaudeStep, downloadLine, setupScreen } from "./setupScreen.ts";

const check = (id: string, status: ReadinessCheck["status"], blocking = true): ReadinessCheck => ({ id, group: id === "server" ? "server" : "bots", title: id, status, summary: "", hint: null, commands: [], action: null, blocking });
const ok = ["server", "control", "bots-instance", "bots-login", "sandbox"].map((id) => check(id, "ok"));
const withCheck = (...changed: ReadonlyArray<ReadinessCheck>) => ({ checks: ok.map((each) => changed.find((other) => other.id === each.id) ?? each) });

describe("the one setup screen", () => {
  it("shows nothing when nothing blocks, and waits while an answer is on its way", () => {
    expect(setupScreen({ checks: ok })).toEqual({ kind: "ready" });
    expect(setupScreen(withCheck(check("bots-login", "pending")))).toEqual({ kind: "checking" });
    expect(setupScreen(withCheck(check("server", "pending")))).toEqual({ kind: "checking" });
  });

  it("reaching the computer first, then the commands' safety check, then Claude, one at a time", () => {
    const sandbox = check("sandbox", "error");
    const login = check("bots-login", "error");
    const server = check("server", "error");
    expect(setupScreen(withCheck(server, login, sandbox))).toEqual({ kind: "fix", check: server });
    expect(setupScreen(withCheck(login, sandbox))).toEqual({ kind: "fix", check: sandbox });
    expect(setupScreen(withCheck(login, check("sandbox", "pending")))).toEqual({ kind: "claude" });
    expect(setupScreen(withCheck(login))).toEqual({ kind: "claude" });
    expect(setupScreen(withCheck(check("bots-instance", "todo")))).toEqual({ kind: "claude" });
    expect(setupScreen(withCheck(sandbox))).toEqual({ kind: "fix", check: sandbox });
  });

  it("a sign-in Claude refused while the server still reads it as there is the one thing to fix, not the Connect Claude card", () => {
    const refused = { ...check("bots-login", "error"), action: "sign-in-again" as const };
    expect(setupScreen(withCheck(refused))).toEqual({ kind: "fix", check: refused });
    // Reaching the computer and the safety check still come first.
    const sandbox = check("sandbox", "error");
    expect(setupScreen(withCheck(refused, sandbox))).toEqual({ kind: "fix", check: sandbox });
  });

  it("Claude needs this browser connected to the computer first", () => {
    const missing = check("control", "warning", false);
    expect(setupScreen(withCheck(missing, check("bots-instance", "todo")))).toEqual({ kind: "fix", check: missing });
    // Not connected, but nothing else blocks: nothing to show.
    expect(setupScreen(withCheck(missing))).toEqual({ kind: "ready" });
  });

  it("a check that can't be read until this browser is connected asks for the connection, not the check's fix", () => {
    // Paired with the code alone: the server answers, the launcher doesn't know this browser, so the
    // sandbox is unread ("unknown"), not missing; connecting is the one thing to do.
    const missing = { ...check("control", "warning", false), action: "pair-control" as const };
    const unread = check("sandbox", "unknown");
    expect(setupScreen(withCheck(missing, unread))).toEqual({ kind: "fix", check: missing });
    expect(setupScreen(withCheck(missing, unread, check("bots-login", "error")))).toEqual({ kind: "fix", check: missing });
    const refused = { ...check("control", "error"), action: "pair-control" as const };
    expect(setupScreen(withCheck(refused, unread))).toEqual({ kind: "fix", check: refused });
    // Still asking the launcher: nothing yet, never the unread check's words.
    expect(setupScreen(withCheck(check("control", "pending", false), unread))).toEqual({ kind: "checking" });
    // Connected and still unknown (an older launcher): the check itself.
    expect(setupScreen(withCheck(unread))).toEqual({ kind: "fix", check: unread });
    // A sandbox that failed is shown, connected or not.
    const failed = check("sandbox", "error");
    expect(setupScreen(withCheck(missing, failed))).toEqual({ kind: "fix", check: failed });
  });

  it("never holds for the server's own providers, its version, push or the first Bot", () => {
    const extra = [{ ...check("p1", "error"), group: "providers" as const }, check("version", "error"), check("push", "error"), check("first-bot", "todo")];
    expect(setupScreen({ checks: [...ok, ...extra] })).toEqual({ kind: "ready" });
  });
});

const state = (raw: unknown): ClaudeSetupState => normalizeClaudeSetup(raw);

describe("the Connect Claude card", () => {
  it("starts with what comes first: set up, install or sign in", () => {
    expect(connectClaudeStep({ need: "set-up", setup: state({ installed: false }) })).toEqual({ kind: "start", then: "set-up" });
    expect(connectClaudeStep({ need: "install", setup: state({ installed: false }) })).toEqual({ kind: "start", then: "install" });
    expect(connectClaudeStep({ need: "sign-in", setup: state({ installed: true }) })).toEqual({ kind: "start", then: "sign-in" });
    expect(connectClaudeStep({ need: "install", setup: null })).toEqual({ kind: "start", then: "install" });
    expect(connectClaudeStep({ need: "ready", setup: null })).toEqual({ kind: "connected" });
  });

  it("shows the download's real progress, then the check, then the sign-in that follows by itself", () => {
    expect(connectClaudeStep({ need: "install", setup: state({ install: { phase: "downloading", receivedBytes: 41e6, totalBytes: 402e6 } }) })).toEqual({ kind: "downloading", receivedBytes: 41e6, totalBytes: 402e6 });
    expect(connectClaudeStep({ need: "install", setup: state({ install: { phase: "checking" } }) })).toEqual({ kind: "verifying" });
    expect(connectClaudeStep({ need: "install", setup: state({ installed: true, install: { phase: "ready" } }) })).toEqual({ kind: "opening" });
    expect(downloadLine(41e6, 402e6)).toBe("41 of 402 MB");
    expect(downloadLine(5e6, null)).toBe("5 MB");
  });

  it("waits for you in the browser with the link (and the code field when asked), then checks", () => {
    const url = "https://claude.ai/oauth/authorize?x=1";
    expect(connectClaudeStep({ need: "sign-in", setup: state({ installed: true, signIn: { phase: "starting" } }) })).toEqual({ kind: "opening" });
    expect(connectClaudeStep({ need: "sign-in", setup: state({ installed: true, signIn: { phase: "waiting", url, needsCode: true } }) })).toEqual({ kind: "browser", url, needsCode: true });
    expect(connectClaudeStep({ need: "sign-in", setup: state({ installed: true, signIn: { phase: "waiting", url: "http://claude.ai/x" } }) })).toEqual({ kind: "opening" });
    expect(connectClaudeStep({ need: "sign-in", setup: state({ installed: true, signIn: { phase: "connected" } }) })).toEqual({ kind: "confirming" });
    expect(connectClaudeStep({ need: "ready", setup: state({ installed: true, signIn: { phase: "connected" } }) })).toEqual({ kind: "connected" });
  });

  it("a failed download, a failed or cancelled sign-in: one sentence, one next step, and Try again", () => {
    const failure = { reason: "checksum", message: "The download didn't match.", next: "Try again." };
    expect(connectClaudeStep({ need: "install", setup: state({ installed: false, install: { phase: "failed", failure } }) })).toEqual({ kind: "failed", message: failure.message, next: failure.next, retry: "install" });
    const cancelled = { reason: "cancelled", message: "Signing in stopped.", next: "Try again when you're ready." };
    expect(connectClaudeStep({ need: "sign-in", setup: state({ installed: true, signIn: { phase: "cancelled", failure: cancelled } }) })).toEqual({ kind: "failed", message: cancelled.message, next: cancelled.next, retry: "sign-in" });
    // An old install failure no longer matters once Claude Code is there.
    expect(connectClaudeStep({ need: "sign-in", setup: state({ installed: true, install: { phase: "failed", failure } }) })).toEqual({ kind: "start", then: "sign-in" });
  });

  it("reads anything unexpected from the launcher as idle", () => {
    expect(normalizeClaudeSetup("nope")).toEqual({ installed: false, install: { phase: "idle", receivedBytes: 0, totalBytes: null, version: null, failure: null }, signIn: { phase: "idle", url: null, needsCode: false, failure: null } });
  });
});
