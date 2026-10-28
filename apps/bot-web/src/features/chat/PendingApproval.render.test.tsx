// @vitest-environment jsdom
/**
 * The docked approval (simplify-v04 change 5, §6 rows 2 and 4): Deny and Allow once are the two
 * visible buttons, Deny never in "⋯"; "Always allow" is only in "⋯" with its exact scope in its
 * label; Enter on the card's buttons never saves a rule.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { PendingApproval } from "@open-bots/bot-ui/chat/PendingApproval";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type ApprovalRow = Extract<BotFeedRow, { kind: "approval" }>;
const ROW = {
  kind: "approval",
  key: "request:r1",
  approval: { requestId: "r1", requestKind: "file-change", createdAt: "2026-10-14T09:00:00Z", prompt: null, appName: null, options: null, live: true, runId: "run-1" },
  title: "Change files?",
  subtitle: "",
  detail: "notes/today.md",
  detailIsCommand: false,
  meta: null,
  app: null,
  toolName: null,
  connector: false,
  toolClass: null,
  web: null,
  actions: [
    { decision: "accept", label: "Allow once", tone: "primary", warning: null },
    { decision: "acceptForSession", label: "Allow edits this session", tone: "secondary", warning: null },
    { decision: "decline", label: "Deny", tone: "ghost", warning: null },
  ],
  via: "approval",
  answers: null,
  note: null,
  request: { tool: null, kind: "file-change", prompt: null, inputLabel: "Files", input: "notes/today.md", inputTruncated: false },
  ended: null,
  toolItemId: null,
  needsFullInput: false,
  header: null,
  continues: false,
} as unknown as ApprovalRow;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});
async function render(props: Partial<Parameters<typeof PendingApproval>[0]> = {}) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const onRespond = vi.fn(async (_decision: string) => null);
  const onAlwaysAllow = vi.fn(async () => null);
  await act(async () =>
    root!.render(createElement(PendingApproval, { row: ROW, onRespond, position: { index: 0, count: 2 }, alwaysAllow: { exact: "/b/cos/notes/today.md", label: "Always allow edits to notes/today.md", onAlwaysAllow }, ...props })),
  );
  return { host: host!, onRespond, onAlwaysAllow };
}

describe("the docked approval on a phone (QA v0.6: a long command keeps the card's width)", () => {
  it("puts ⋯ over the View full request line only, so the target has the row's full width", async () => {
    const before = globalThis.matchMedia;
    globalThis.matchMedia = ((query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} })) as never;
    try {
      const { host } = await render({ row: { ...ROW, detail: "rsync -av --delete ./drafts/offsite-0/ backup:/srv/offsite/very/long/path/segment/0/", detailIsCommand: true } as ApprovalRow });
      const row = host.querySelector("[data-testid=approval-target-row]")!;
      const slot = host.querySelector("[data-testid=approval-more-slot]")!;
      expect(slot).not.toBeNull();
      expect(slot.className).toContain("absolute");
      expect(slot.parentElement).toBe(row);
      // The target's button takes the row; only its View full request line keeps clear of ⋯.
      const toggle = host.querySelector("[data-testid=approval-target-toggle]")!;
      expect(toggle.className).toContain("flex-1");
      expect(toggle.querySelector("[data-testid=approval-view-request]")!.className).toContain("pe-12");
      expect(row.querySelector("[data-testid=approval-more]")).not.toBeNull();
    } finally {
      globalThis.matchMedia = before;
    }
  });
});

describe("the docked approval", () => {
  it("shows the target, Deny and Allow once as buttons (Deny first), and 1/N", async () => {
    const { host } = await render();
    expect(host.querySelector("[data-testid=approval-target]")?.textContent).toBe("notes/today.md");
    const visible = [...host.querySelectorAll("[data-decision]")].map((element) => [element.getAttribute("data-decision"), element.textContent]);
    expect(visible).toEqual([
      ["decline", "Deny"],
      ["accept", "Allow once"],
    ]);
    expect(host.querySelector("[data-testid=dock-count]")?.textContent).toBe("1 of 2");
    // Neither the session grant nor Always allow is on the card itself.
    expect(host.querySelector("[data-decision=acceptForSession], [data-decision=always]")).toBeNull();
  });

  it("keeps the session grant and Always allow (its scope in its label) in ⋯, never Deny", async () => {
    const { host, onAlwaysAllow } = await render();
    await act(async () => host.querySelector<HTMLElement>("[data-testid=approval-more]")!.click());
    const menu = document.querySelector("[role=menu]")!;
    expect(menu.querySelector("[data-decision=decline]")).toBeNull();
    expect(menu.querySelector("[data-decision=acceptForSession]")?.textContent).toBe("Allow edits this session");
    const always = menu.querySelector<HTMLElement>("[data-testid=approval-always-allow]")!;
    expect(always.querySelector("[data-testid=always-allow-label]")?.textContent).toBe("Always allow edits to notes/today.md");
    expect(always.getAttribute("title")).toBe("Saves a rule for exactly: /b/cos/notes/today.md");
    await act(async () => always.click());
    expect(onAlwaysAllow).toHaveBeenCalledTimes(1);
  });

  it("Enter on its buttons answers once or denies, never saves a rule", async () => {
    const { host, onRespond, onAlwaysAllow } = await render();
    // Nothing of the card takes the focus by itself: the composer keeps it.
    expect(host.contains(document.activeElement)).toBe(false);
    for (const decision of ["decline", "accept"]) {
      const button = host.querySelector<HTMLButtonElement>(`[data-decision=${decision}]`)!;
      button.focus();
      // A keyboard activation is a click with no pointer.
      await act(async () => button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
    }
    expect(onRespond.mock.calls.map(([decision]) => decision)).toEqual(["decline", "accept"]);
    expect(onAlwaysAllow).not.toHaveBeenCalled();
    // Not even from inside "⋯": Enter on Always allow does nothing; a click (or Space) saves the rule.
    await act(async () => host.querySelector<HTMLElement>("[data-testid=approval-more]")!.click());
    const always = document.querySelector<HTMLElement>("[data-testid=approval-always-allow]")!;
    always.focus();
    await act(async () => always.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(onAlwaysAllow).not.toHaveBeenCalled();
  });

  it("a browser site's rule is its own button beside Allow once: Allow for this site, never in ⋯ or on Enter", async () => {
    const offer = { exact: "news.test", label: "Allow for this site", note: "Scout can then open pages there without asking; sending data still asks each time.", button: { label: "Allow for this site", testId: "approval-site-allow" } };
    const onAlwaysAllow = vi.fn(async () => null);
    const { host } = await render({ alwaysAllow: { ...offer, onAlwaysAllow } });
    const visible = [...host.querySelectorAll("[data-decision]")].map((element) => [element.getAttribute("data-decision"), element.textContent]);
    expect(visible).toEqual([
      ["decline", "Deny"],
      ["accept", "Allow once"],
      ["always", "Allow for this site"],
    ]);
    expect(host.querySelector("[data-testid=approval-always-exact]")?.textContent).toContain("Allow for this site saves a rule for exactly news.test");
    const button = host.querySelector<HTMLElement>("[data-testid=approval-site-allow]")!;
    const pressed = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => void button.dispatchEvent(pressed));
    expect(pressed.defaultPrevented).toBe(true);
    expect(onAlwaysAllow).not.toHaveBeenCalled();
    await act(async () => button.click());
    expect(onAlwaysAllow).toHaveBeenCalledTimes(1);
    // "⋯" keeps only the session grant: no "Always allow" item.
    await act(async () => host.querySelector<HTMLElement>("[data-testid=approval-more]")!.click());
    expect(document.querySelector("[role=menu] [data-testid=approval-always-allow]")).toBeNull();
    expect(document.querySelector("[role=menu] [data-decision=acceptForSession]")).not.toBeNull();
  });
});


describe("the docked approval: why it asks (Tots item 4)", () => {
  it("shows the request's reason under the target as plain text, and nothing without one", async () => {
    const { host } = await render({ row: { ...ROW, reason: "Saving <i>today's</i> notes" } as ApprovalRow });
    const reason = host.querySelector("[data-testid=approval-reason]")!;
    expect(reason.textContent).toBe("The Bot says: Saving <i>today's</i> notes");
    expect(reason.querySelector("i")).toBeNull();
    // Under the target, not in place of it.
    expect(host.querySelector("[data-testid=approval-target]")!.textContent).toBe("notes/today.md");
    await act(async () => root?.unmount());
    host.remove();
    const plain = await render();
    expect(plain.host.querySelector("[data-testid=approval-reason]")).toBeNull();
  });
});
