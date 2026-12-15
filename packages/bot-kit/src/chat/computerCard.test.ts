// The computer's confirm card (docs/hld/computer-use.md `preview_confirm`): Claude asks with kind
// `command` and a prompt that carries the token; Codex with an `mcp-elicitation` from the `computer`
// server that drops the summary. Both read "Allow this in the browser?" with the summary, Allow once
// and Deny only, and the token is nowhere: not the card, not View full request, not the steps.
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { replayThreadChatSteps } from "@open-bots/t3-adapter/fixtures";
import type { ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { createBotFeedDeriver } from "./feed.ts";
import type { BotFeedRow } from "./feedRows.ts";
import { COMPUTER_CONFIRM_NO_SUMMARY, COMPUTER_CONFIRM_TITLE } from "./feedRules.ts";
import { isoAt } from "./format.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const recorded = JSON.parse(fs.readFileSync(path.join(repo, "packages/t3-adapter/src/testdata/fake-approvals.json"), "utf8")) as { stream: unknown[] };
const waiting = replayThreadChatSteps(recorded.stream as never).find((view) => view.pending.approvals.length > 0)!;
const TOKEN = "cu_AAAAAAAAAAAAAAAAAAAAAA";
const SUMMARY = "Open shop.example? https://shop.example/cart";

type Provider = "claude" | "codex";

function chatFor(provider: Provider, input: Record<string, unknown>, resolved: "accept" | null = null): ThreadChatView {
  const approval = waiting.pending.approvals[0]!;
  const toolIndex = waiting.items.findIndex((item) => item.kind === "command");
  const old = waiting.items[toolIndex]! as unknown as Record<string, unknown>;
  const nativeId = provider === "claude" ? "toolu_m3_confirm_1" : "call_m3_1";
  const { command: _c, exitCode: _e, program: _p, failed: _f, workspacePreparation: _w, ...rest } = old;
  const tool = {
    ...rest,
    kind: "tool",
    nativeId,
    toolName: provider === "claude" ? "mcp__computer__preview_confirm" : "computer.preview_confirm",
    t3Tool: null,
    t3ToolLabel: null,
    toolSource: { key: "mcp:computer", name: "Computer", kind: "integration" },
    input: { kind: "object", value: input },
    outputFailed: false,
    outputOmitted: false,
    outputIds: {},
    htmlRender: null,
  };
  const pending =
    provider === "claude"
      ? { ...approval, requestKind: "command", nativeId, prompt: `mcp__computer__preview_confirm: ${JSON.stringify(input)}`, appName: null, options: null }
      : {
          ...approval,
          requestKind: "mcp-elicitation",
          nativeId: "mcp-elicitation:computer",
          prompt: 'Allow the computer MCP server to run tool "preview_confirm"?',
          appName: "computer",
          options: [
            { decision: "cancel", label: "Cancel", warning: null },
            { decision: "decline", label: "Decline", warning: null },
            { decision: "accept", label: "Approve", warning: null },
          ],
        };
  const items: Array<{ readonly kind: string }> = waiting.items.map((item, index) =>
    index === toolIndex ? tool : item.kind === "approval" && item.requestId === approval.requestId ? { ...item, nativeId: pending.nativeId, requestKind: pending.requestKind, prompt: pending.prompt, appName: pending.appName } : item,
  );
  // Once answered, T3's turn item for the request stands where the card was.
  if (resolved !== null && !items.some((item) => item.kind === "approval")) {
    items.push({ ...rest, id: "approval-item-1", kind: "approval", type: "approval_request", status: "completed", requestId: approval.requestId, requestKind: pending.requestKind, prompt: pending.prompt, appName: pending.appName, options: null, nativeId: pending.nativeId } as never);
  }
  const requests =
    resolved === null
      ? waiting.requests
      : [...waiting.requests.filter((request) => request.id !== approval.requestId), { id: approval.requestId, kind: pending.requestKind, status: "resolved", nativeId: pending.nativeId, decision: resolved, interruption: null, resolvedAt: "2026-10-14T11:59:00.000Z" }];
  return { ...waiting, items, requests, pending: { ...waiting.pending, approvals: resolved === null ? [pending] : [] } } as unknown as ThreadChatView;
}

function derive(provider: Provider, input: Record<string, unknown>, options: { readonly pendingSummary?: string | null; readonly resolved?: "accept" } = {}): ReadonlyArray<BotFeedRow> {
  const chat = chatFor(provider, input, options.resolved ?? null);
  const gate = provider === "codex" ? { verdicts: new Map([[waiting.pending.approvals[0]!.requestId, null]]), sessionRefused: new Set<string>() } : null;
  return createBotFeedDeriver()(chat, {
    expandedRunIds: new Set(chat.runs.map((run) => run.id)),
    now: Date.parse("2026-10-14T12:00:00Z"),
    locale: "en-US",
    timeZone: "UTC",
    approvalGate: gate,
    computerPendingSummary: options.pendingSummary ?? null,
  });
}

const cardOf = (rows: ReadonlyArray<BotFeedRow>) => rows.find((row): row is Extract<BotFeedRow, { kind: "approval" }> => row.kind === "approval");

describe("the computer's confirm card", () => {
  for (const provider of ["claude", "codex"] as const) {
    it(`${provider}: "Allow this in the browser?", the summary, Allow once and Deny; no token anywhere`, () => {
      const rows = derive(provider, { token: TOKEN, summary: SUMMARY });
      const card = cardOf(rows)!;
      expect(card.title).toBe(COMPUTER_CONFIRM_TITLE);
      expect(card.subtitle).toBe("");
      expect(card.detail).toBe(SUMMARY);
      expect(card.detailIsCommand).toBe(false);
      expect(card.actions.map((action) => action.label)).toEqual(["Allow once", "Deny"]);
      expect(card.request.prompt).toBeNull();
      expect(card.request.input).toBe(SUMMARY);
      const text = JSON.stringify(rows.map((row) => ({ ...row, approval: undefined })));
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain("MCP");
      expect(text).not.toContain("Run a command?");
    });
  }

  it("Codex without a summary on the call: the host's pending summary, else a plain line, never the prompt", () => {
    expect(cardOf(derive("codex", { token: TOKEN }, { pendingSummary: "Pay at shop.example?" }))!.detail).toBe("Pay at shop.example?");
    const bare = cardOf(derive("codex", { token: TOKEN }))!;
    expect(bare.detail).toBe(COMPUTER_CONFIRM_NO_SUMMARY);
    expect(bare.request.input).toBeNull();
  });

  it("the closed card's line says what was allowed, and the step log shows no token", () => {
    const rows = derive("claude", { token: TOKEN, summary: SUMMARY }, { resolved: "accept" });
    const outcome = rows.find((row) => row.kind === "outcome") as { readonly text: string; readonly detail: string | null } | undefined;
    expect(outcome?.text).toBe("Allowed once");
    expect(outcome?.detail).toBe(SUMMARY);
    const steps = rows.filter((row) => row.kind === "steps").flatMap((row) => (row as { readonly steps: ReadonlyArray<{ readonly label: string; readonly detail: string | null }> }).steps);
    expect(steps.some((step) => step.label === `Asked you: ${SUMMARY}`)).toBe(true);
    expect(JSON.stringify(rows.map((row) => ({ ...row, approval: undefined })))).not.toContain(TOKEN);
  });

  it("a navigate the browser gated reads Asked to open until its confirm goes through, then Went to", () => {
    const stepsOf = (chat: ThreadChatView) => {
      const rows = createBotFeedDeriver()(chat, { expandedRunIds: new Set(chat.runs.map((run) => run.id)), now: Date.parse("2026-10-14T12:00:00Z"), locale: "en-US", timeZone: "UTC", approvalGate: null, computerPendingSummary: null });
      return rows.filter((row) => row.kind === "steps").flatMap((row) => (row as { readonly steps: ReadonlyArray<{ readonly label: string }> }).steps.map((step) => step.label));
    };
    const withNavigate = (chat: ThreadChatView, confirmStatus: string) => {
      const index = chat.items.findIndex((item) => item.kind === "tool");
      const confirm = chat.items[index]! as unknown as Record<string, unknown>;
      const navigate = { ...confirm, id: "nav-1", nativeId: "toolu_nav_1", toolName: "mcp__computer__preview_navigate", status: "completed", input: { kind: "object", value: { url: "https://shop.example/cart" } } };
      const items = [...chat.items.slice(0, index), navigate, { ...confirm, status: confirmStatus }, ...chat.items.slice(index + 1)];
      return { ...chat, items } as unknown as ThreadChatView;
    };
    expect(stepsOf(withNavigate(chatFor("claude", { token: TOKEN, summary: SUMMARY }, "accept"), "running"))).toContain("Asked to open shop.example/cart");
    const done = stepsOf(withNavigate(chatFor("claude", { token: TOKEN, summary: SUMMARY }, "accept"), "completed"));
    expect(done).toContain("Went to shop.example/cart");
    expect(done).not.toContain("Asked to open shop.example/cart");
  });
});

describe("a browser call while the computer is off", () => {
  // The Bot called preview_status after Off: Claude 2.1.312 answers "No such tool available" (it dropped
  // the server), older Claude the server's "The computer is off for this Bot."; T3 keeps only "failed".
  const base = chatFor("claude", { token: TOKEN, summary: SUMMARY }, "accept");
  const chat = { ...base, items: base.items.map((item) => (item.kind === "tool" ? { ...item, toolName: "mcp__computer__preview_status", toolSource: null, input: { kind: "object", value: {} }, outputFailed: true } : item)) } as unknown as ThreadChatView;
  const startedAt = Date.parse(chat.items.find((item) => item.kind === "tool")!.startedAt!);
  const labels = (computerOffSince: string | null) =>
    createBotFeedDeriver()(chat, { expandedRunIds: new Set(chat.runs.map((run) => run.id)), now: Date.parse("2026-10-14T12:00:00Z"), locale: "en-US", timeZone: "UTC", approvalGate: null, computerOffSince })
      .filter((row) => row.kind === "steps")
      .flatMap((row) => (row as { readonly steps: ReadonlyArray<{ readonly label: string }> }).steps.map((step) => step.label));

  it("reads Tried to use its computer, which is off, once the launcher says it was off by then", () => {
    expect(labels(isoAt(startedAt - 1000))).toContain("Tried to use its computer, which is off");
    // Not off (or off only later): the plain failed step.
    expect(labels(null)).toContain("Checked the browser");
    expect(labels(isoAt(startedAt + 60_000))).not.toContain("Tried to use its computer, which is off");
  });
});
