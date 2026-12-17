// @vitest-environment jsdom
/**
 * Drafts edited in place (research 25 §5 row 7): the card looks as it does until Edit (or a tap on
 * the text); then T3's textarea; once changed and closed, the owner's words against the Bot's
 * (added tinted, removed struck) with Reset; Send hands over only what changed, then allows. The
 * destination's checks still hold, and a draft with no editable text keeps Edit = reply in chat.
 */
import { connectorTool, draftEditable, presentOutboundDraft, type BotFeedRow } from "@open-bots/bot-kit/chat";
import { ApprovalCard, DraftCard } from "@open-bots/bot-ui/chat/Cards";
import { PendingApproval } from "@open-bots/bot-ui/chat/PendingApproval";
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
// View full request's scroll area asks its elements for their animations (jsdom has none).
(HTMLElement.prototype as { getAnimations?: () => Animation[] }).getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type DraftRow = Extract<BotFeedRow, { kind: "draft" }>;
type ApprovalRow = Extract<BotFeedRow, { kind: "approval" }>;

function draftRow(tool: string, input: Record<string, unknown>): DraftRow {
  const draft = presentOutboundDraft(tool, { kind: "object", value: input })!;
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
    editable: draftEditable(connectorTool(tool)!, { kind: "object", value: input }, { email: draft.kind === "email" }),
    header: null,
    continues: false,
  };
}

const LILET_INPUT = { userId: "me", to: "Lilet Park <lilet.park@northwind.example>", subject: "Re: Q4 renewal", body: "Hi Lilet, happy to sign this week." };
const LILET = draftRow("connectors.gmail_users_messages_send", LILET_INPUT);
const EXEC_TEAM = draftRow("connectors.slack_chat_post_message", { channel: "C07EXEC01", channel_name: "exec-team", is_private: false, num_members: 240, team: "Acme", text: "Balances: …" });
const RAW = draftRow("connectors.gmail_users_messages_send", { userId: "me", raw: "VG86IGxpbGV0QG5vcnRod2luZC5leGFtcGxlDQpTdWJqZWN0OiBIaQ0KDQpIZWxsbw" });
const CHAT = "env-1|thread-a";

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
const click = (element: Element | null) => act(async () => (element as HTMLElement).click());
/** Types into a controlled field the way a person does (React's onChange runs). */
async function type(element: HTMLElement | null, value: string) {
  const field = element?.matches("input, textarea") ? (element as HTMLInputElement | HTMLTextAreaElement) : element!.querySelector<HTMLTextAreaElement>("textarea, input")!;
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const body = (view: HTMLElement) => view.querySelector<HTMLTextAreaElement>("[data-testid=draft-edit-body] textarea, textarea[data-testid=draft-edit-body]");
const subject = (view: HTMLElement) => view.querySelector<HTMLInputElement>("input[data-testid=draft-edit-subject], [data-testid=draft-edit-subject] input");

describe("a draft edited in place", () => {
  it("at rest the card is as it was: the text, Send, Edit; no field, no highlight", async () => {
    const view = await render(createElement(DraftCard, { onRespond: async () => null, onSendEdited: async () => null, row: LILET, memoryScope: CHAT }));
    expect(view.querySelector("textarea")).toBeNull();
    expect($(view, "draft-edited")).toBeNull();
    expect($(view, "draft-diff")).toBeNull();
    expect($(view, "draft-body")?.textContent).toBe(LILET_INPUT.body);
    expect($(view, "draft-edit")?.textContent).toBe("Edit");
  });

  it("Edit opens the subject and the body; Done shows your words against the Bot's; Send hands over only what changed", async () => {
    const onRespond = vi.fn(async () => null);
    const onSendEdited = vi.fn(async (_fields: Readonly<Record<string, string>>) => null);
    const view = await render(createElement(DraftCard, { onRespond, onSendEdited, row: LILET, memoryScope: CHAT }));
    await click($(view, "draft-edit"));
    expect(body(view)?.value).toBe(LILET_INPUT.body);
    expect(subject(view)?.value).toBe(LILET_INPUT.subject);
    expect(document.activeElement).toBe(body(view));
    expect($(view, "draft-edit")?.textContent).toBe("Done");
    await type(body(view), "Hi Lilet, happy to sign today.");
    expect($(view, "draft-edited")?.textContent).toContain("You edited this.");
    await click($(view, "draft-edit"));
    expect(view.querySelector("textarea")).toBeNull();
    const diff = $(view, "draft-diff")!;
    expect([...diff.querySelectorAll("del")].map((part) => part.textContent)).toEqual(["this week."]);
    expect([...diff.querySelectorAll("ins")].map((part) => part.textContent)).toEqual(["today."]);
    // The subject is untouched: shown as it was, no highlight.
    expect($(view, "draft-diff-subject")).toBeNull();
    // View full request shows what will go: the Bot's arguments with your text in place, the destination as it was.
    await click($(view, "draft-view-request"));
    const shown = JSON.parse($(view, "draft-request")!.querySelector("pre")!.textContent!);
    expect(shown).toEqual({ ...LILET_INPUT, body: "Hi Lilet, happy to sign today." });
    expect($(view, "draft-request")?.textContent).toContain("with your edit");
    await click($(view, "destination-confirm"));
    await click($(view, "draft-send"));
    expect(onSendEdited).toHaveBeenCalledWith({ body: "Hi Lilet, happy to sign today." });
    expect(onRespond).not.toHaveBeenCalled();
  });

  it("Reset goes back to the Bot's version, and Send then sends it as it was", async () => {
    const onRespond = vi.fn(async () => null);
    const onSendEdited = vi.fn(async () => null);
    const view = await render(createElement(DraftCard, { onRespond, onSendEdited, row: LILET, memoryScope: CHAT }));
    await click($(view, "draft-body"));
    await type(subject(view), "Re: Q4 renewal (signed)");
    await click($(view, "draft-edit"));
    expect($(view, "draft-diff-subject")?.querySelector("ins")?.textContent?.trim()).toBe("(signed)");
    await click($(view, "draft-reset"));
    expect($(view, "draft-diff-subject")).toBeNull();
    expect($(view, "draft-edited")).toBeNull();
    await click($(view, "destination-confirm"));
    await click($(view, "draft-send"));
    expect(onRespond).toHaveBeenCalledWith("accept");
    expect(onSendEdited).not.toHaveBeenCalled();
  });

  it("an edit never skips the destination's checks", async () => {
    const onSendEdited = vi.fn(async () => null);
    const view = await render(createElement(DraftCard, { onRespond: async () => null, onSendEdited, row: EXEC_TEAM, memoryScope: CHAT }));
    await click($(view, "draft-edit"));
    expect(subject(view)).toBeNull();
    await type(body(view), "Nothing sensitive here.");
    const send = $(view, "draft-send") as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(send.title).toBe("Confirm the destination first");
    await click($(view, "destination-confirm"));
    expect(send.disabled).toBe(false);
    await click(send);
    expect(onSendEdited).toHaveBeenCalledWith({ text: "Nothing sensitive here." });
  });

  it("what was typed is kept across a remount (the dock remounts its cards)", async () => {
    let view = await render(createElement(DraftCard, { onRespond: async () => null, onSendEdited: async () => null, row: LILET, memoryScope: CHAT }));
    await click($(view, "draft-edit"));
    await type(body(view), "Kept.");
    await act(async () => root?.unmount());
    host?.remove();
    view = await render(createElement(DraftCard, { onRespond: async () => null, onSendEdited: async () => null, row: LILET, memoryScope: CHAT }));
    expect(body(view)?.value).toBe("Kept.");
  });

  it("Ask for changes (the old Edit: decline and say what to change) is in ⋯ once the text is editable", async () => {
    const onAskChanges = vi.fn();
    const view = await render(createElement(DraftCard, { onRespond: async () => null, onSendEdited: async () => null, onAskChanges, row: LILET }));
    await click(view.querySelector("[aria-label='More actions']"));
    const item = document.querySelector<HTMLElement>("[data-testid=draft-ask-changes]");
    expect(item?.textContent).toBe("Ask for changes");
    await click(item);
    expect(onAskChanges).toHaveBeenCalledTimes(1);
  });

  it("Gmail's raw message isn't edited in place: Edit stays the reply in chat it was", async () => {
    expect(RAW.editable).toBeNull();
    const onAskChanges = vi.fn();
    const view = await render(createElement(DraftCard, { onRespond: async () => null, onSendEdited: async () => null, onAskChanges, row: RAW }));
    await click($(view, "draft-edit"));
    expect(onAskChanges).toHaveBeenCalledTimes(1);
    expect(view.querySelector("textarea")).toBeNull();
  });

  it("in the chat: Send hands the edit over with the call's own arguments, then the destination is remembered", async () => {
    const respondEdited = vi.fn(async () => null);
    const onAccepted = vi.fn();
    const drafts: DraftDestinationContext = { accountFor: () => ({ account: "pat@example.com", accounts: 1 }), known: () => true, onAccepted };
    const view = await render(createElement(Feed, feedProps(LILET, drafts, { respondEdited })));
    await click($(view, "draft-edit"));
    await type(body(view), "Signed.");
    if ($(view, "destination-confirm")) await click($(view, "destination-confirm"));
    await click($(view, "draft-send"));
    expect(respondEdited).toHaveBeenCalledWith("r1", { toolName: LILET.toolName, connector: true }, { tool: "gmail_users_messages_send", input: LILET_INPUT, fields: { body: "Signed." } });
    expect(onAccepted).toHaveBeenCalledWith("r1", ["mail:lilet.park@northwind.example"]);
  });

  it("a failed hand-off sends nothing and says so on the card", async () => {
    const respondEdited = vi.fn(async () => "Couldn't hand over your edit, so nothing was sent. Try again.");
    const onAccepted = vi.fn();
    const drafts: DraftDestinationContext = { accountFor: () => ({ account: "pat@example.com", accounts: 1 }), known: () => true, onAccepted };
    const view = await render(createElement(Feed, feedProps(LILET, drafts, { respondEdited })));
    await click($(view, "draft-edit"));
    await type(body(view), "Signed.");
    if ($(view, "destination-confirm")) await click($(view, "destination-confirm"));
    await click($(view, "draft-send"));
    expect(view.querySelector("[role=alert]")?.textContent).toBe("Couldn't hand over your edit, so nothing was sent. Try again.");
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("outside a Bot's chat (no launcher to keep the edit) the card is today's", async () => {
    const view = await render(createElement(Feed, { ...feedProps(LILET, null, {}), actions: { onEditDraft: () => {}, onRetryRun: () => {} } }));
    await click($(view, "draft-edit"));
    expect(view.querySelector("textarea")).toBeNull();
  });
});

describe("an app write edited in place (the docked approval)", () => {
  const input = { title: "Vendor sync, Oct 14", text: "Agreed: renewal at $18.4k." };
  const tool = "connectors.notes_notes_create";
  const row = {
    kind: "approval",
    key: "request:w1",
    approval: { requestId: "w1", requestKind: "command", createdAt: "2026-10-14T09:00:00Z", prompt: null, appName: null, options: null, live: true, runId: "run-1" },
    title: "Create note?",
    subtitle: "",
    detail: input.text,
    detailIsCommand: false,
    meta: null,
    app: { slug: "notes", label: "Notes", kind: "docs", icon: "file-text" },
    toolName: tool,
    connector: true,
    toolClass: "write",
    web: null,
    actions: [
      { decision: "accept", label: "Allow once", tone: "primary", warning: null },
      { decision: "decline", label: "Deny", tone: "ghost", warning: null },
    ],
    via: "approval",
    answers: null,
    note: null,
    request: { tool, kind: "command", prompt: null, inputLabel: "Arguments", input: JSON.stringify(input, null, 2), inputTruncated: false, why: "Changes ask first." },
    ended: null,
    toolItemId: "item-1",
    needsFullInput: false,
    editable: draftEditable(connectorTool(tool)!, { kind: "object", value: input }, { email: false }),
    header: null,
    continues: false,
  } as unknown as ApprovalRow;

  it("Deny and Allow once stay the two buttons; Edit is a link beside View full request; Allow once hands the edit over", async () => {
    const onRespond = vi.fn(async () => null);
    const onAllowEdited = vi.fn(async () => null);
    const view = await render(createElement(PendingApproval, { row, onRespond, onAllowEdited, memoryScope: CHAT }));
    expect([...view.querySelectorAll("button[data-decision]")].map((button) => button.getAttribute("data-decision")).sort()).toEqual(["accept", "decline"]);
    expect($(view, "draft-edit")?.tagName).toBe("BUTTON");
    expect($(view, "draft-edit")?.hasAttribute("data-decision")).toBe(false);
    await click($(view, "draft-edit"));
    // The target gives way to the editor (no second copy of the text).
    expect($(view, "approval-target")).toBeNull();
    await type(body(view), "Agreed: renewal at $18.4k, credits carry over.");
    await click($(view, "draft-edit"));
    expect([...$(view, "draft-diff")!.querySelectorAll("ins")].map((part) => part.textContent?.trim())).toEqual(["$18.4k, credits carry over."]);
    await click(view.querySelector("button[data-decision=accept]"));
    expect(onAllowEdited).toHaveBeenCalledWith({ text: "Agreed: renewal at $18.4k, credits carry over." });
    expect(onRespond).not.toHaveBeenCalled();
  });

  it("Deny with an edit waiting just denies", async () => {
    const onRespond = vi.fn(async () => null);
    const onAllowEdited = vi.fn(async () => null);
    const view = await render(createElement(PendingApproval, { row, onRespond, onAllowEdited, memoryScope: CHAT }));
    await click($(view, "draft-edit"));
    await type(body(view), "Changed.");
    await click(view.querySelector("button[data-decision=decline]"));
    expect(onRespond).toHaveBeenCalledWith("decline");
    expect(onAllowEdited).not.toHaveBeenCalled();
  });

  it("names its app once, in its chip; why it asked is one tap away, in View full request", async () => {
    const view = await render(createElement(PendingApproval, { row, onRespond: async () => null, onAllowEdited: async () => null }));
    const card = $(view, "approval-card")!;
    expect(card.textContent!.match(/Notes/g)).toEqual(["Notes"]);
    expect($(view, "approval-why")).toBeNull();
    await click($(view, "approval-view-request"));
    expect($(view, "approval-why")?.textContent).toBe("Changes ask first.");
    // The same card in the chat (not docked) says it the same way.
    await act(async () => root?.unmount());
    host?.remove();
    const inFeed = await render(createElement(ApprovalCard, { row, onRespond: async () => null }));
    expect($(inFeed, "approval-card")!.textContent!.match(/Notes/g)).toEqual(["Notes"]);
    await click($(inFeed, "approval-view-request"));
    expect($(inFeed, "approval-why")?.textContent).toBe("Changes ask first.");
  });

  it("on a phone, Edit sits beside View full request on one line above Allow once and Deny, not alone under them", async () => {
    const before = globalThis.matchMedia;
    globalThis.matchMedia = ((query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} })) as never;
    try {
      const view = await render(createElement(PendingApproval, { row, onRespond: async () => null, onAllowEdited: async () => null }));
      const line = $(view, "approval-target-line")!;
      expect([...line.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["View full request", "Edit"]);
      expect(view.querySelectorAll("[data-testid=draft-edit]").length).toBe(1);
      // The line comes before the decisions: the card ends on Allow once and Deny.
      const deny = view.querySelector("button[data-decision=decline]")!;
      expect(line.compareDocumentPosition(deny) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // Editing, the target gives way to the editor and Done editing stays beside View full request.
      await click($(view, "draft-edit"));
      expect($(view, "approval-target-line")).toBeNull();
      expect($(view, "draft-edit")?.textContent).toBe("Done editing");
      expect($(view, "draft-edit")?.parentElement).toBe($(view, "approval-view-request")?.parentElement);
    } finally {
      globalThis.matchMedia = before;
    }
  });

  it("without onAllowEdited nothing is editable", async () => {
    const view = await render(createElement(PendingApproval, { row, onRespond: async () => null }));
    expect($(view, "draft-edit")).toBeNull();
    expect($(view, "approval-target")?.textContent).toBe(input.text);
  });
});

function feedProps(row: DraftRow, drafts: DraftDestinationContext | null, extra: Record<string, unknown>) {
  const noop = async () => null;
  return {
    actions: { onEditDraft: () => {}, onRetryRun: () => {}, botSlug: "chief", chatScope: CHAT },
    bot: { name: "Chief of Staff", shape: "squircle", color: null },
    bottomInset: 100,
    controller: {
      chat: { history: { hasMore: false, loading: false, error: null }, sync: { status: "live", error: null } },
      rows: [row],
      respond: noop,
      respondEdited: noop,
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
      ...extra,
    } as never,
    drafts,
    empty: null,
    environmentId: "env" as never,
  };
}
