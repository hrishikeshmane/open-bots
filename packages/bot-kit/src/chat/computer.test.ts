import type { ChatItem } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { COMPUTER_OFF_STEP, computerCallWhileOff, computerNavigateGates, computerShotName, computerShotOf, computerSteps, computerStepText, computerToolOf, isComputerConfirm, isComputerConfirmApproval, isComputerConfirmPrompt, isComputerTool, lastComputerActivity, siteOf } from "./computer.ts";
import { stepFor } from "./steps.ts";

const tool = (id: string, t3Tool: string | null, value: Record<string, unknown>, status = "completed", minute = 41): ChatItem =>
  ({
    id,
    kind: "tool",
    type: "dynamic_tool",
    status,
    title: null,
    runId: "r1",
    providerTurnId: null,
    nativeId: null,
    parentItemId: null,
    position: minute,
    visibility: "local",
    startedAt: `2026-10-14T14:${minute}:00.000Z`,
    completedAt: `2026-10-14T14:${minute}:05.000Z`,
    updatedAt: `2026-10-14T14:${minute}:05.000Z`,
    toolName: t3Tool ? `mcp__t3-code__${t3Tool}` : "Read",
    t3Tool,
    t3ToolLabel: null,
    toolSource: null,
    input: { kind: "object", value },
    outputFailed: false,
    outputOmitted: false,
    outputIds: {},
    htmlRender: null,
  }) as unknown as ChatItem;

describe("the computer's action log", () => {
  it("names sites without query strings or long paths", () => {
    expect(siteOf("https://www.portal.northwind.co/?next=/a")).toBe("portal.northwind.co");
    expect(siteOf("https://portal.northwind.co/login")).toBe("portal.northwind.co/login");
    expect(siteOf("https://a.test/a/very/long/path/that/goes/on")).toBe("a.test");
    expect(siteOf(42)).toBeNull();
  });

  it("turns T3 preview calls into sentences and never repeats typed text", () => {
    const items = [
      tool("1", "preview_open", { url: "https://portal.northwind.co/" }, "completed", 41),
      tool("2", "preview_type", { text: "hunter2", locator: { label: "Work email" } }, "completed", 41),
      tool("3", "preview_status", {}, "completed", 42),
      tool("4", null, {}, "completed", 42),
      tool("5", "preview_click", { locator: { role: "button", name: "Continue" } }, "failed", 42),
      tool("6", "t3_preview_close", {}, "running", 43),
    ];
    const steps = computerSteps(items, { locale: "en-US", timeZone: "America/Los_Angeles" });
    expect(steps.map((step) => [step.time, step.text, step.failed, step.running])).toEqual([
      ["7:41 AM", "Opened portal.northwind.co", false, false],
      ["7:41 AM", "Typed into “Work email”", false, false],
      ["7:42 AM", "Clicked “Continue”", true, false],
      ["7:43 AM", "Closed the browser", false, true],
    ]);
    expect(JSON.stringify(steps)).not.toContain("hunter2");
    expect(lastComputerActivity(items)).toBe("2026-10-14T14:43:05.000Z");
    expect(lastComputerActivity([])).toBeNull();
  });
});

describe("OpenBots' own computer tools", () => {
  const ours = (id: string, toolName: string, value: Record<string, unknown>, nativeId: string | null = null): ChatItem =>
    ({ ...(tool(id, null, value) as unknown as Record<string, unknown>), toolName, nativeId, toolSource: { key: "mcp:computer", name: "Computer", kind: "integration" } }) as unknown as ChatItem;

  it("matches the computer server's names on Claude and Codex, and T3's", () => {
    expect(computerToolOf("mcp__computer__preview_click")).toBe("preview_click");
    expect(computerToolOf("computer.preview_navigate")).toBe("preview_navigate");
    expect(computerToolOf("t3_preview_open")).toBe("preview_open");
    expect(computerToolOf("mcp__connectors__preview_click")).toBeNull();
    expect(computerToolOf("mcp__computer__evil")).toBeNull();
    expect(isComputerTool("mcp__computer__preview_snapshot")).toBe(true);
    expect(isComputerTool("Read")).toBe(false);
  });

  it("labels our steps, a screenshot and a confirm (its summary, never its token)", () => {
    const items = [
      ours("a", "mcp__computer__preview_navigate", { url: "https://www.shop.example/cart?x=1" }),
      ours("b", "computer.preview_click", { ref: "e3" }),
      ours("c", "mcp__computer__preview_snapshot", { includeImage: true }),
      ours("d", "mcp__computer__preview_confirm", { token: "cu_AAAAAAAAAAAAAAAAAAAAAA", summary: "Buy 1 item at shop.example?" }),
      ours("e", "mcp__computer__preview_status", {}),
    ];
    const steps = computerSteps(items, { timeZone: "UTC" });
    expect(steps.map((step) => step.text)).toEqual(["Went to shop.example/cart", "Clicked on the page", "Took a screenshot", "Asked you: Buy 1 item at shop.example?"]);
    expect(JSON.stringify(steps)).not.toContain("cu_");
    expect(lastComputerActivity(items)).not.toBeNull();
    expect(computerStepText("preview_confirm", {})).toBe("Asked you before going ahead");
  });

  it("a thumbnail only for the computer server's snapshot with an image", () => {
    expect(computerShotOf(ours("c", "mcp__computer__preview_snapshot", { includeImage: true }, "toolu_01X") as never)).toBe("toolu_01X.jpg");
    expect(computerShotOf(ours("c", "mcp__computer__preview_snapshot", {}, "toolu_01X") as never)).toBeNull();
    expect(computerShotOf(ours("c", "mcp__computer__preview_click", { includeImage: true }, "toolu_01X") as never)).toBeNull();
    expect(computerShotOf(ours("c", "mcp__computer__preview_snapshot", { includeImage: true }, "../x") as never)).toBeNull();
    expect(computerShotName("call_1")).toBe("call_1.jpg");
  });

  it("knows a confirm by its call, its Codex elicitation or its prompt", () => {
    expect(isComputerConfirm("mcp__computer__preview_confirm", null)).toBe(true);
    expect(isComputerConfirm("computer.preview_confirm", "mcp:computer")).toBe(true);
    expect(isComputerConfirm("mcp__computer__preview_click", "mcp:computer")).toBe(false);
    expect(isComputerConfirmApproval({ requestKind: "mcp-elicitation", prompt: "x", appName: "computer", nativeId: "mcp-elicitation:computer" }, null)).toBe(true);
    expect(isComputerConfirmApproval({ requestKind: "command", prompt: 'mcp__computer__preview_confirm: {"token":"cu_A","summary":"s"}' }, null)).toBe(true);
    expect(isComputerConfirmApproval({ requestKind: "command", prompt: "rm -rf x" }, null)).toBe(false);
    expect(isComputerConfirmPrompt('Allow the computer MCP server to run tool "preview_confirm"?')).toBe(true);
  });
});

describe("a gated navigate: asked until allowed", () => {
  const ours = (id: string, name: string, value: Record<string, unknown>, over: Record<string, unknown> = {}): ChatItem =>
    ({ ...(tool(id, null, value) as unknown as Record<string, unknown>), toolName: `mcp__computer__${name}`, toolSource: { key: "mcp:computer", name: "Computer", kind: "integration" }, ...over }) as unknown as ChatItem;
  const OPEN = { token: "cu_AAAAAAAAAAAAAAAAAAAAAA", summary: "Open example.com? https://example.com/" };
  const navigate = ours("n", "preview_navigate", { url: "example.com" });
  const labels = (items: ReadonlyArray<ChatItem>) => computerSteps(items, { timeZone: "UTC" }).map((step) => step.text);

  it("says Asked to open while its confirm waits, is denied or refused, and Went to once the confirm went through", () => {
    expect(labels([navigate])).toEqual(["Went to example.com"]);
    expect(labels([navigate, ours("c", "preview_confirm", OPEN, { status: "running" })])[0]).toBe("Asked to open example.com");
    expect(labels([navigate, ours("c", "preview_confirm", OPEN, { status: "failed" })])[0]).toBe("Asked to open example.com");
    expect(labels([navigate, ours("c", "preview_confirm", OPEN, { outputFailed: true })])[0]).toBe("Asked to open example.com");
    expect(labels([navigate, ours("c", "preview_confirm", OPEN)])[0]).toBe("Went to example.com");
    // Asked again after a refusal, then allowed: the latest confirm decides.
    expect(labels([navigate, ours("c1", "preview_confirm", OPEN, { outputFailed: true }), ours("c2", "preview_confirm", OPEN)])[0]).toBe("Went to example.com");
    expect(computerNavigateGates([navigate, ours("c", "preview_confirm", OPEN, { status: "running" })]).get("n")).toBe("asked");
  });

  it("only a confirm to open, right after the navigate in its run, is the navigate's", () => {
    const send = { token: OPEN.token, summary: "Send data (POST) to example.com? https://example.com/f" };
    expect(computerNavigateGates([navigate, ours("c", "preview_confirm", send, { status: "running" })]).size).toBe(0);
    // A click came between: the confirm is the click's (a link it followed).
    expect(computerNavigateGates([navigate, ours("k", "preview_click", { ref: "e1" }), ours("c", "preview_confirm", OPEN, { status: "running" })]).size).toBe(0);
    // Reads in between don't change whose it is.
    expect(computerNavigateGates([navigate, ours("s", "preview_snapshot", {}), ours("c", "preview_confirm", OPEN, { status: "running" })]).get("n")).toBe("asked");
    // Another run's confirm is not this navigate's.
    expect(computerNavigateGates([navigate, ours("c", "preview_confirm", OPEN, { status: "running", runId: "r2" })]).size).toBe(0);
    // Another server's preview_confirm is not the computer's.
    const other = { ...(ours("c", "preview_confirm", OPEN, { status: "running" }) as unknown as Record<string, unknown>), toolName: "preview_confirm", toolSource: { key: "mcp:other", name: "Other", kind: "integration" } } as unknown as ChatItem;
    expect(computerNavigateGates([navigate, other]).size).toBe(0);
  });

  it("the chat's step row follows the gate (stepFor's navigateGate)", () => {
    expect(stepFor(navigate, { navigateGate: "asked" })?.label).toBe("Asked to open example.com");
    expect(stepFor(navigate, { navigateGate: "allowed" })?.label).toBe("Went to example.com");
    expect(stepFor(navigate)?.label).toBe("Went to example.com");
    expect(computerStepText("preview_navigate", {}, "asked")).toBe("Asked to open a page");
  });
});

describe("a browser call while the computer is off", () => {
  // Claude 2.1.312 drops the computer's tools from a running session once it is turned off ("No such
  // tool available"); older Claude reaches the server, which answers "The computer is off for this
  // Bot.". T3 keeps neither text, only that the call failed: the launcher's offSince says why.
  const call = (id: string, toolName: string, minute: number, failed: { readonly status?: string; readonly outputFailed?: boolean } = { outputFailed: true }): ChatItem =>
    ({ ...(tool(id, null, {}, failed.status ?? "completed", minute) as unknown as Record<string, unknown>), toolName, toolSource: null, outputFailed: failed.outputFailed ?? false }) as unknown as ChatItem;
  const OFF = "2026-10-14T14:42:30.000Z";

  it("knows a failed browser call made after the computer was turned off", () => {
    expect(computerCallWhileOff(call("s", "mcp__computer__preview_status", 43), OFF)).toBe(true);
    expect(computerCallWhileOff(call("c", "computer.preview_click", 43, { status: "failed" }), OFF)).toBe(true);
    // Before it was turned off, a call that worked, no off time, another tool: not the computer being off.
    expect(computerCallWhileOff(call("e", "mcp__computer__preview_status", 41), OFF)).toBe(false);
    expect(computerCallWhileOff(call("w", "mcp__computer__preview_status", 43, { outputFailed: false }), OFF)).toBe(false);
    expect(computerCallWhileOff(call("n", "mcp__computer__preview_status", 43), null)).toBe(false);
    expect(computerCallWhileOff(call("r", "mcp__connectors__send", 43), OFF)).toBe(false);
  });

  it(`the step row says so, not a failed "Checked the browser"`, () => {
    const failed = call("s", "mcp__computer__preview_status", 43);
    expect(stepFor(failed)?.label).toBe("Checked the browser");
    const row = stepFor(failed, { computerOff: true });
    expect(row?.label).toBe(COMPUTER_OFF_STEP);
    expect(COMPUTER_OFF_STEP).toBe("Tried to use its computer, which is off");
    expect(row?.status).toBe("neutral");
    expect(stepFor(call("n", "mcp__computer__preview_navigate", 43), { computerOff: true })?.label).toBe(COMPUTER_OFF_STEP);
    // A call that is no browser call keeps its own label.
    expect(stepFor(call("r", "Read", 43), { computerOff: true })?.label).not.toBe(COMPUTER_OFF_STEP);
  });
});
