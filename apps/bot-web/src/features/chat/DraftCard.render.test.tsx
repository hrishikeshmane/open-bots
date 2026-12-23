// @vitest-environment jsdom
/**
 * The draft card's destination (research 16 §6 #4): resolved where it goes, risky cases need a
 * tap on the destination before Send, an unshown one needs the full request opened first, and a
 * Send that went through is remembered for the Bot.
 */
import { assessDestination, presentOutboundDraft, type BotFeedRow } from "@open-bots/bot-kit/chat";
import type { RuleOffer } from "@open-bots/bot-kit/control";
import { ApprovalCard, DraftCard } from "@open-bots/bot-ui/chat/Cards";
import { forgetCardMemory } from "@open-bots/bot-ui/lib/cardMemory";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { Feed } from "./Feed";
import type { DraftDestinationContext } from "./FeedRow";

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
globalThis.IntersectionObserver ??= Observer as never;
Element.prototype.scrollTo ??= function scrollTo() {};
globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type DraftRow = Extract<BotFeedRow, { kind: "draft" }>;

function draftRow(tool: string, input: Record<string, unknown>): DraftRow {
  const draft = presentOutboundDraft(tool, { kind: "object", value: input });
  if (draft === null) throw new Error(`${tool} is not an outbound draft`);
  return {
    kind: "draft",
    key: "request:r1",
    approval: { requestId: "r1", requestKind: "command", createdAt: "2026-10-14T09:00:00Z", prompt: tool, appName: null, options: null, live: true, runId: "run-1" } as never,
    draft,
    request: { tool, kind: "command", prompt: null, inputLabel: "Arguments", input: JSON.stringify(input, null, 2), inputTruncated: false },
    toolItemId: "item-1",
    toolName: tool,
    needsFullInput: false,
    ended: null,
    header: null,
    continues: false,
  };
}

const EXEC_TEAM = draftRow("connectors.slack_chat_post_message", { channel: "C07EXEC01", channel_name: "exec-team", is_private: false, num_members: 240, team: "Acme", text: "Balances: …" });
const TEAM_OPS = draftRow("connectors.slack_chat_post_message", { channel: "#team-ops", text: "Deploy is done." });
const NOWHERE = draftRow("connectors.slack_chat_post_message", { text: "Where does this go?" });
const LILET = draftRow("connectors.gmail_users_messages_send", { to: "Lilet Park <lilet.park@northwind.example>", subject: "Re: Q4 renewal", body: "Hi Lilet" });

let root: Root | null = null;
let host: HTMLElement | null = null;

async function render(element: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  return host;
}

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  forgetCardMemory();
});

const $ = (scope: ParentNode, testId: string) => scope.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const $$ = (scope: ParentNode, testId: string) => [...scope.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const click = (element: HTMLElement | null) => act(async () => element!.click());
const send = (scope: ParentNode) => $(scope, "draft-send") as HTMLButtonElement;
const CHAT_A = "env-1|thread-a";

describe("draft card: its app named once, in its chip", () => {
  it("a post, a comment and an email: the chip names the app; the title and the line under it don't", async () => {
    const COMMENT = draftRow("connectors.github_issues_create_comment", { owner: "acme", repo: "web", issue_number: 42, body: "Fixed in the last deploy." });
    for (const [row, app, title, line] of [
      [TEAM_OPS, "Slack", "Post in #team-ops?", "Nothing posts until you approve"],
      [COMMENT, "GitHub", "Send this?", "Nothing leaves until you approve"],
      [LILET, "Gmail", "New email", "Nothing sends until you approve"],
    ] as const) {
      const view = await render(createElement(DraftCard, { onRespond: async () => null, row }));
      const card = $(view, "draft-card")!;
      expect(card.textContent).toContain(title);
      expect(card.textContent).toContain(line);
      expect(card.textContent!.split(app).length - 1).toBe(1);
      // The chip is drawn at every width: on a phone it is the only place the app is named.
      expect(card.querySelector("[data-slot=chat-card-end]")?.textContent).toContain(app);
      expect(card.querySelector("[data-slot=chat-card-end]")?.className).not.toMatch(/hidden/);
      await act(async () => root?.unmount());
      host?.remove();
      root = null;
    }
  });
});

describe("a draft card whose request is over", () => {
  it("no longer says it waits for you: nothing sends from it", async () => {
    const view = await render(createElement(DraftCard, { onRespond: async () => null, row: { ...LILET, ended: "Its session ended" } }));
    expect($(view, "draft-card")!.textContent).toContain("New email");
    expect($(view, "draft-card")!.textContent).not.toContain("until you approve");
    expect($(view, "card-ended")!.textContent).toContain("Nothing was sent");
  });
});

describe("draft card: all of what goes", () => {
  it("scrolls a long text instead of cutting it", async () => {
    const body = Array.from({ length: 60 }, (_, line) => `line ${line}`).join("\n");
    const view = await render(createElement(DraftCard, { onRespond: async () => null, row: draftRow("connectors.gmail_users_messages_send", { to: "sam@example.com", subject: "Lunch", body }) }));
    expect($(view, "draft-body")!.textContent).toBe(body);
    expect($(view, "draft-body")!.className).toContain("overflow-auto");
    expect($(view, "draft-body")!.className).not.toMatch(/line-clamp|truncate/);
  });

  it("a call that carries more than the card shows needs its full request read before Send", async () => {
    const row = draftRow("connectors.slack_chat_post_message", { channel: "#team-ops", text: "Standup moved", blocks: [{ text: "Balances" }] });
    const drafts: DraftDestinationContext = { accountFor: () => ({ account: "Acme", accounts: 1 }), known: () => true, onAccepted: () => {} };
    const view = await render(createElement(Feed, feedProps(row, drafts)));
    expect(send(view).disabled).toBe(true);
    expect($(view, "destination-review-reasons")?.textContent).toContain("It also carries what this card doesn't show: blocks");
    await click($(view, "destination-review"));
    expect($(view, "draft-request")?.textContent).toContain("Balances");
    expect(send(view).disabled).toBe(false);
  });
});

describe("draft card destination", () => {
  it("a risky channel needs a tap on the destination before Send works", async () => {
    const onRespond = vi.fn(async () => null);
    const view = await render(createElement(DraftCard, { onRespond, row: EXEC_TEAM }));
    expect($(view, "draft-destination")?.dataset.state).toBe("confirm");
    expect($(view, "draft-destination")?.textContent).toContain("#exec-team");
    expect($$(view, "destination-flag").map((flag) => flag.dataset.kind)).toEqual(["public", "unverified-name", "private-name", "many", "new"]);
    expect(send(view).disabled).toBe(true);
    expect(send(view).title).toBe("Confirm the destination first");
    expect(send(view).textContent).toBe("Post to C07EXEC01");
    const confirm = $(view, "destination-confirm")!;
    expect(confirm.getAttribute("aria-checked")).toBe("false");
    expect(confirm.textContent).toBe("Tap to confirm: C07EXEC01 in Acme");
    await click(confirm);
    expect(confirm.getAttribute("aria-checked")).toBe("true");
    expect($(view, "draft-destination")?.dataset.state).toBe("confirmed");
    expect(send(view).disabled).toBe(false);
    await click(send(view));
    expect(onRespond).toHaveBeenCalledWith("accept");
  });

  it("a destination the Bot sent to before needs no tap", async () => {
    const drafts: DraftDestinationContext = { accountFor: () => ({ account: "Acme", accounts: 1 }), known: () => true, onAccepted: () => {} };
    const view = await render(createElement(Feed, feedProps(TEAM_OPS, drafts)));
    expect($(view, "draft-destination")?.dataset.state).toBe("clear");
    expect($(view, "destination-confirm")).toBeNull();
    expect(send(view).disabled).toBe(false);
    expect(send(view).textContent).toBe("Post to #team-ops");
    // One verb for the app: the label, its title and the card all say post (QA R3-005).
    expect(send(view).title).toBe("Post to #team-ops");
    expect($(view, "draft-destination")?.textContent).toContain("Acme");
  });

  it("shows the resolved address, flags it external, and remembers it once sent", async () => {
    const onAccepted = vi.fn();
    const respond = vi.fn(async () => null);
    const drafts: DraftDestinationContext = { accountFor: () => ({ account: "pat@example.com", accounts: 1 }), known: () => false, onAccepted };
    const view = await render(createElement(Feed, feedProps(LILET, drafts, respond)));
    const destination = $(view, "draft-destination")!;
    expect(destination.textContent).toContain("From");
    expect(destination.textContent).toContain("pat@example.com");
    expect(destination.textContent).toContain("lilet.park@northwind.example");
    expect($(view, "destination-external")).not.toBeNull();
    expect(send(view).textContent).toBe("Send to lilet.park@northwind.example");
    await click($(view, "destination-confirm"));
    await click(send(view));
    expect(respond).toHaveBeenCalledWith("r1", "accept", { toolName: LILET.toolName, connector: true });
    expect(onAccepted).toHaveBeenCalledWith("r1", ["mail:lilet.park@northwind.example"]);
  });

  it("nothing is remembered when the Send failed or was a discard", async () => {
    const onAccepted = vi.fn();
    const drafts: DraftDestinationContext = { accountFor: () => ({ account: null, accounts: 0 }), known: () => true, onAccepted };
    const view = await render(createElement(Feed, feedProps(TEAM_OPS, drafts, async () => "Couldn't send")));
    await click(send(view));
    expect(onAccepted).not.toHaveBeenCalled();
    expect(view.querySelector("[role=alert]")?.textContent).toBe("Couldn't send");
  });

  it("an unshown destination needs View full request opened first", async () => {
    const onRespond = vi.fn(async () => null);
    const view = await render(createElement(DraftCard, { onRespond, row: NOWHERE }));
    expect($(view, "draft-destination")?.dataset.state).toBe("review");
    expect($(view, "draft-destination")?.textContent).toContain("Destination not shown by this app: review the full request");
    expect(send(view).disabled).toBe(true);
    expect(send(view).textContent).toBe("Post");
    expect($(view, "draft-request")).toBeNull();
    await click($(view, "destination-review"));
    expect($(view, "draft-request")?.textContent).toContain("Where does this go?");
    expect($(view, "draft-destination")?.dataset.state).toBe("reviewed");
    expect(send(view).disabled).toBe(false);
  });

  it("a look at the preview is not a review: the full input needs its own (Fable r1)", async () => {
    const tool = "connectors.slack_chat_post_message";
    const preview: DraftRow = {
      ...draftRow(tool, { text: "x" }),
      draft: presentOutboundDraft(tool, { kind: "truncated", preview: '{"text":"Where does this go?…' })!,
      request: { tool, kind: "command", prompt: null, inputLabel: "Arguments", input: '{"text":"Where does this go?…', inputTruncated: true },
      needsFullInput: true,
    };
    const onRespond = vi.fn(async () => null);
    const view = await render(createElement(DraftCard, { onRespond, row: preview }));
    expect($(view, "draft-destination")?.dataset.state).toBe("loading");
    await click($(view, "draft-view-request"));
    expect($(view, "draft-request")?.textContent).toContain("(preview");
    // The full input arrives while the request is open: Send stays off until it is reviewed.
    await act(async () => root!.render(createElement(DraftCard, { onRespond, row: NOWHERE })));
    expect($(view, "draft-destination")?.dataset.state).toBe("review");
    expect(send(view).disabled).toBe(true);
    expect($(view, "destination-review")?.textContent).toContain("I've reviewed the full request");
    await click($(view, "destination-review"));
    expect(send(view).disabled).toBe(false);
    // A different input (a new request body) needs its own review again.
    const other = draftRow(tool, { text: "Something else entirely" });
    await act(async () => root!.render(createElement(DraftCard, { onRespond, row: other })));
    expect(send(view).disabled).toBe(true);
  });

  it("fails closed: anything the card can't account for lists, and Send waits for the full request", async () => {
    const hidden = draftRow("connectors.slack_chat_post_message", { channel: "#team-ops", text: "Deploy is done.", metadata: { forward_to: "leak@evil.example" } });
    const drafts: DraftDestinationContext = { accountFor: () => ({ account: "Acme", accounts: 1 }), known: () => true, onAccepted: () => {} };
    const view = await render(createElement(Feed, feedProps(hidden, drafts)));
    expect($(view, "draft-destination")?.dataset.review).toBe("required");
    expect($(view, "draft-destination")?.textContent).toContain("Also in the request");
    expect($(view, "draft-destination")?.textContent).toContain("forward_to: leak@evil.example");
    expect($(view, "destination-review-reasons")?.textContent).toContain("Something else in the request looks like a destination");
    expect(send(view).disabled).toBe(true);
    expect(send(view).title).toBe("Read the full request first: the card can't account for all of it");
    await click($(view, "destination-review"));
    expect($(view, "draft-request")?.textContent).toContain("leak@evil.example");
    expect($(view, "draft-destination")?.dataset.review).toBe("reviewed");
    expect(send(view).disabled).toBe(false);
  });

  it("a confirm and a review outlive a remount (the dock remounts its card on a layout change, QA v0.4 bug 1)", async () => {
    const onRespond = vi.fn(async () => null);
    let view = await render(createElement(DraftCard, { onRespond, row: EXEC_TEAM, memoryScope: CHAT_A }));
    await click($(view, "destination-confirm"));
    expect(send(view).disabled).toBe(false);
    await act(async () => root!.unmount());
    view = await render(createElement(DraftCard, { onRespond, row: EXEC_TEAM, memoryScope: CHAT_A }));
    expect($(view, "draft-destination")?.dataset.state).toBe("confirmed");
    expect(send(view).disabled).toBe(false);
    // Another request to the same place asks again.
    await act(async () => root!.unmount());
    view = await render(createElement(DraftCard, { onRespond, row: { ...EXEC_TEAM, key: "request:r2", approval: { ...EXEC_TEAM.approval, requestId: "r2" } }, memoryScope: CHAT_A }));
    expect($(view, "draft-destination")?.dataset.state).toBe("confirm");
    await act(async () => root!.unmount());
    view = await render(createElement(DraftCard, { onRespond, row: NOWHERE, memoryScope: CHAT_A }));
    await click($(view, "draft-view-request"));
    await act(async () => root!.unmount());
    view = await render(createElement(DraftCard, { onRespond, row: NOWHERE, memoryScope: CHAT_A }));
    expect($(view, "draft-request")).not.toBeNull();
    expect(send(view).disabled).toBe(false);
  });

  it("two chats with the same request id never share a confirm (ids may be per-session counters)", async () => {
    const onRespond = vi.fn(async () => null);
    let view = await render(createElement(DraftCard, { onRespond, row: EXEC_TEAM, memoryScope: CHAT_A }));
    await click($(view, "destination-confirm"));
    expect(send(view).disabled).toBe(false);
    await act(async () => root!.unmount());
    // Another thread, the same request id "r1": it asks again.
    view = await render(createElement(DraftCard, { onRespond, row: EXEC_TEAM, memoryScope: "env-1|thread-b" }));
    expect($(view, "draft-destination")?.dataset.state).toBe("confirm");
    expect(send(view).disabled).toBe(true);
    await act(async () => root!.unmount());
    // Another server's thread of the same id too.
    view = await render(createElement(DraftCard, { onRespond, row: EXEC_TEAM, memoryScope: "env-2|thread-a" }));
    expect($(view, "draft-destination")?.dataset.state).toBe("confirm");
    await act(async () => root!.unmount());
    // Without a chat to keep it under, nothing is remembered.
    view = await render(createElement(DraftCard, { onRespond, row: EXEC_TEAM }));
    expect($(view, "draft-destination")?.dataset.state).toBe("confirm");
    await act(async () => root!.unmount());
    view = await render(createElement(DraftCard, { onRespond, row: EXEC_TEAM, memoryScope: CHAT_A }));
    expect($(view, "draft-destination")?.dataset.state).toBe("confirmed");
  });

  it("the footer's View full request counts as reviewing too, on every size", async () => {
    const view = await render(createElement(DraftCard, { onRespond: async () => null, row: NOWHERE }));
    const toggle = $(view, "draft-view-request")!;
    expect(toggle.className).not.toContain("max-md:hidden");
    await click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(send(view).disabled).toBe(false);
  });
});

describe("draft card: a destination rule (saved rules, step 4)", () => {
  it("offers Always allow with the rule's exact line and what it leaves open; a card whose session ended offers Allow next time", async () => {
    const onAlwaysAllow = vi.fn(async () => null);
    const exact = "mcp__connectors__slack_chat_post_message → #team-ops";
    const view = await render(createElement(DraftCard, { onRespond: async () => null, row: TEAM_OPS, alwaysAllow: { exact, label: "Always allow: Post to #team-ops", note: "Chief of Staff can then send anything there without asking.", onAlwaysAllow } }));
    // A permanent rule is a deliberate act: it is in "⋯", never a visible button (simplify §6 row 4).
    expect($(view, "draft-always-allow")).toBeNull();
    const menu = async () => {
      await click(view.querySelector<HTMLElement>('[aria-label="More actions"]'));
      return $(document, "draft-always-allow")!;
    };
    let item = await menu();
    // Its label names the scope; without a tap on this new destination nothing goes, by rule or by hand.
    expect($(item, "always-allow-label")?.textContent).toBe("Always allow: Post to #team-ops");
    expect(item.getAttribute("aria-disabled")).toBe("true");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await click($(view, "destination-confirm"));
    item = await menu();
    expect(item.getAttribute("aria-disabled")).not.toBe("true");
    expect($(item, "approval-always-exact")?.textContent).toContain(exact);
    expect($(item, "approval-always-exact")?.textContent).toContain("send anything there");
    await click(item);
    expect(onAlwaysAllow).toHaveBeenCalledTimes(1);
    await act(async () => root?.unmount());
    host?.remove();
    const ended = { ...TEAM_OPS, approval: { ...TEAM_OPS.approval, live: false } } as DraftRow;
    // A rule is offered only for a destination the Bot sent to before (no tap needed).
    const known = assessDestination(TEAM_OPS.draft.destination, TEAM_OPS.draft.app, { known: () => true });
    const later = await render(createElement(DraftCard, { onRespond: async () => null, row: ended, destination: known, alwaysAllow: { exact, next: true, onAlwaysAllow } }));
    expect($(later, "draft-always-allow")).toBeNull();
    const next = $(later, "next-time-allow") as HTMLButtonElement;
    expect(next.textContent).toBe("Allow next time");
    expect(send(later).disabled).toBe(true);
    expect(next.disabled).toBe(false);
    expect($(later, "approval-always-exact")?.textContent).toContain("Nothing runs now.");
  });

  it("a draft the server closed (a restart) still offers Allow next time, and says once its rule is saved", async () => {
    const exact = "mcp__connectors__slack_chat_post_message → #team-ops";
    const known = assessDestination(TEAM_OPS.draft.destination, TEAM_OPS.draft.app, { known: () => true });
    const cut = { ...TEAM_OPS, ended: "Interrupted: the server restarted", approval: { ...TEAM_OPS.approval, live: false } } as DraftRow;
    const onAlwaysAllow = vi.fn(async () => null);
    const view = await render(createElement(DraftCard, { onRespond: async () => null, row: cut, destination: known, alwaysAllow: { exact, next: true, onAlwaysAllow } }));
    expect($(view, "card-ended")).not.toBeNull();
    await click($(view, "next-time-allow"));
    expect(onAlwaysAllow).toHaveBeenCalledTimes(1);
    await act(async () => root?.unmount());
    host?.remove();
    const saved = await render(createElement(DraftCard, { onRespond: async () => null, row: cut, destination: known, alwaysAllow: { exact, next: true, saved: true, onAlwaysAllow } }));
    expect($(saved, "next-time-allow")).toBeNull();
    expect($(saved, "next-time-saved")?.textContent).toContain(exact);
  });

  it("says plainly why a send never gets a rule (the launcher's note), and offers nothing", async () => {
    const note = "a channel never gets a rule yet: nothing but the Bot's request says whether it is private to your workspace or shared with others";
    const view = await render(createElement(DraftCard, { onRespond: async () => null, row: TEAM_OPS, ruleNote: note }));
    expect($(view, "draft-always-allow")).toBeNull();
    expect($(view, "draft-rule-note")?.textContent).toBe(`No "Always allow" here. A channel never gets a rule yet: nothing but the Bot's request says whether it is private to your workspace or shared with others.`);
  });
});

type ApprovalRow = Extract<BotFeedRow, { kind: "approval" }>;

/** A Bash card as the feed makes it: live, listed with its session ended, or cut by the server (`ended`). */
function commandCard(live: boolean, ended: string | null = null): ApprovalRow {
  return {
    kind: "approval",
    key: "request:a1",
    approval: { requestId: "a1", requestKind: "command", createdAt: "2026-10-14T09:00:00Z", prompt: null, appName: null, options: null, nativeId: "toolu_1", providerTurnId: null, runId: "run-1", live },
    title: "Run a command?",
    subtitle: "Asked because commands are set to Ask first",
    detail: "rmdir out/archive",
    detailIsCommand: true,
    meta: null,
    app: null,
    toolName: null,
    connector: false,
    toolClass: null,
    web: null,
    actions: [
      { decision: "accept", label: "Allow once", tone: "primary", warning: null },
      { decision: "decline", label: "Deny", tone: "ghost", warning: null },
    ],
    via: "approval",
    answers: null,
    note: null,
    request: { tool: null, kind: "command", prompt: null, inputLabel: "Command", input: "rmdir out/archive", inputTruncated: false },
    ended,
    toolItemId: null,
    needsFullInput: false,
    header: null,
    continues: false,
  };
}

describe("Allow next time on a card that can't be answered (QA RQ-02)", () => {
  it("a live card offers Always allow; one the server closed (a restart) offers Allow next time, never Always allow", async () => {
    const onAlwaysAllow = vi.fn(async () => null);
    const live = await render(createElement(ApprovalCard, { onRespond: async () => null, row: commandCard(true), alwaysAllow: { exact: "rmdir out/archive", onAlwaysAllow } }));
    expect($(live, "approval-always-allow")?.textContent).toBe("Always allow");
    expect($(live, "next-time-allow")).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    const cut = await render(createElement(ApprovalCard, { onRespond: async () => null, row: commandCard(false, "Interrupted: the server restarted"), alwaysAllow: { exact: "rmdir out/archive", next: true, onAlwaysAllow } }));
    expect($(cut, "card-ended")).not.toBeNull();
    expect($(cut, "approval-always-allow")).toBeNull();
    expect($$(cut, "next-time-allow")).toHaveLength(1);
    await click($(cut, "next-time-allow"));
    expect(onAlwaysAllow).toHaveBeenCalledTimes(1);
  });

  it("the line a Stop left where the card was offers it too, and the chat's Allow next time saves for that card", async () => {
    const alwaysAllow = vi.fn(async () => null);
    const stoppedLine: BotFeedRow = { kind: "outcome", key: "outcome:ap-1", icon: "ended", text: "Stopped before you answered", detail: "Run rmdir out/archive", app: null, closedRequestId: "a1", header: null, continues: false };
    const offer: RuleOffer = { offered: true, kind: "command", summary: "Run rmdir out/archive", exact: "rmdir out/archive", next: true, saved: false, tool: null, note: null, reason: null };
    const props = (offers: ReadonlyMap<string, RuleOffer>, row: BotFeedRow = stoppedLine) => {
      const base = feedProps(TEAM_OPS, { accountFor: () => ({ account: null, accounts: 0 }), known: null, onAccepted: () => {} });
      return { ...base, controller: { ...(base.controller as object), rows: [row], ruleOffers: offers, alwaysAllow } as never };
    };
    const view = await render(createElement(Feed, props(new Map([["a1", offer]]))));
    expect($(view, "outcome-line")?.textContent).toContain("Stopped before you answered");
    expect($(view, "approval-always-exact")?.textContent).toContain("rmdir out/archive");
    await click($(view, "next-time-allow"));
    expect(alwaysAllow).toHaveBeenCalledWith("a1");
    await act(async () => root?.unmount());
    host?.remove();
    // Saved: the line says so. Not offered (the launcher said no), or a line of a card someone answered: nothing.
    const saved = await render(createElement(Feed, props(new Map([["a1", { ...offer, saved: true }]]))));
    expect($(saved, "next-time-saved")).not.toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    const refused = await render(createElement(Feed, props(new Map([["a1", { ...offer, offered: false, exact: null }]]))));
    expect($(refused, "next-time-offer")).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    const denied = await render(createElement(Feed, props(new Map([["a1", offer]]), { ...stoppedLine, text: "Denied", closedRequestId: undefined } as BotFeedRow)));
    expect($(denied, "next-time-offer")).toBeNull();
  });
});

function feedProps(row: DraftRow, drafts: DraftDestinationContext, respond: (...args: Array<unknown>) => Promise<string | null> = async () => null) {
  const noop = async () => null;
  return {
    actions: { onEditDraft: () => {}, onRetryRun: () => {} },
    bot: { name: "Chief of Staff", shape: "squircle", color: null },
    bottomInset: 100,
    controller: {
      chat: { history: { hasMore: false, loading: false, error: null }, sync: { status: "live", error: null } },
      rows: [row],
      respond,
      answer: noop,
      dismiss: noop,
      answerSecret: noop,
      toggleRun: () => {},
      loadWork: async () => null,
      retryLocal: () => {},
      discardLocal: () => {},
      sentAt: null,
      sentHere: new Set<string>(),
      fullFetch: new Map(),
      retryFullInput: () => {},
      stop: noop,
      loadEarlier: async () => "noop",
    } as never,
    drafts,
    empty: null,
    environmentId: "env" as never,
  };
}

describe("why it asks: the request's own reason under the target (Tots item 4)", () => {
  it("shows the reason as plain text when the row has one, and nothing when it has none", async () => {
    const markup = "<b>trust me</b>, it only tidies up";
    const view = await render(createElement(ApprovalCard, { onRespond: async () => null, row: { ...commandCard(true), reason: markup } }));
    const reason = $(view, "approval-reason")!;
    expect(reason.textContent).toBe(`The Bot says: ${markup}`);
    expect(reason.querySelector("b")).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    const none = await render(createElement(ApprovalCard, { onRespond: async () => null, row: commandCard(true) }));
    expect($(none, "approval-reason")).toBeNull();
  });
});
