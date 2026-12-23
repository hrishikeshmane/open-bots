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
      // The target takes the row's width; only the View full request line under it keeps clear of ⋯.
      const target = host.querySelector("[data-testid=approval-target]")!;
      expect(target.parentElement).toBe(row);
      expect(target.closest("button")).toBeNull();
      const toggle = host.querySelector("[data-testid=approval-target-toggle]")!;
      expect(toggle.parentElement?.getAttribute("data-testid")).toBe("approval-target-line");
      expect(toggle.parentElement?.className).toContain("pe-12");
      expect(toggle.className).toContain("min-h-11");
      expect(toggle.querySelector("[data-testid=approval-view-request]")).not.toBeNull();
      await act(async () => (toggle as HTMLElement).click());
      expect(host.querySelector("[data-testid=approval-request]")).not.toBeNull();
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

  it("an Allow that waits names the command, and offers Stop, Take it back and Deny; no second Allow", async () => {
    const takeBack = vi.fn();
    const stop = vi.fn(async () => "It can't be stopped now.");
    const { host, onRespond } = await render({ held: { note: { kind: "waiting", command: "npm run build", threadId: "t2" }, text: "Waiting for a command to finish.", takeBack, stop } });
    expect(host.querySelector("[data-testid=held-edit]")?.textContent).toContain("Waiting for a command to finish.");
    expect(host.querySelector("[data-testid=held-edit-command]")?.textContent).toBe("npm run build");
    expect([...host.querySelectorAll("[data-decision]")].map((element) => element.getAttribute("data-decision"))).toEqual(["decline"]);
    expect(host.querySelector("[data-testid=approval-more]")).toBeNull();
    await act(async () => host.querySelector<HTMLElement>("[data-testid=held-edit-take-back]")!.click());
    expect(takeBack).toHaveBeenCalledTimes(1);
    await act(async () => host.querySelector<HTMLElement>("[data-testid=held-edit-stop]")!.click());
    expect(host.querySelector("[data-testid=held-edit]")?.textContent).toContain("It can't be stopped now.");
    await act(async () => host.querySelector<HTMLElement>("[data-decision=decline]")!.click());
    expect(onRespond).toHaveBeenCalledWith("decline");
  });

  it("Deny works while the card's own Allow is still on its way", async () => {
    let settle: (value: null) => void = () => {};
    const onRespond = vi.fn((decision: string) => (decision === "accept" ? new Promise<null>((resolve) => (settle = resolve)) : Promise.resolve(null)));
    const { host } = await render({ onRespond });
    await act(async () => host.querySelector<HTMLElement>("[data-decision=accept]")!.click());
    expect(host.querySelector<HTMLButtonElement>("[data-decision=decline]")!.disabled).toBe(true);
    await act(async () => root!.render(createElement(PendingApproval, { row: ROW, onRespond, held: { note: { kind: "waiting", command: null, threadId: null }, text: "Waiting", takeBack: () => {} } })));
    expect(host.querySelector("[data-testid=held-edit-stop]")).toBeNull();
    await act(async () => host.querySelector<HTMLElement>("[data-decision=decline]")!.click());
    expect(onRespond.mock.calls.map(([decision]) => decision)).toEqual(["accept", "decline"]);
    await act(async () => settle(null));
  });

  it("says why nothing was allowed, with every answer still there; an edit that waits by itself has nothing to take back", async () => {
    const { host } = await render({ held: { note: { kind: "refused", why: "x" }, text: "OpenBots isn't running." } });
    expect(host.querySelector("[data-testid=held-edit]")?.textContent).toBe("OpenBots isn't running.");
    expect(host.querySelector("[data-decision=accept]")).not.toBeNull();
    await act(async () => root!.render(createElement(PendingApproval, { row: ROW, onRespond: async () => null, held: { note: { kind: "waiting", command: "make", threadId: null }, text: "Waiting" } })));
    expect(host.querySelector("[data-testid=held-edit-take-back]")).toBeNull();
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
    // One decision row (FLOW-WALK A9): Deny, the site's rule, Allow once (the primary) last.
    expect(visible).toEqual([
      ["decline", "Deny"],
      ["always", "Allow for this site"],
      ["accept", "Allow once"],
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

describe("the docked approval says where a link leads and what doesn't show", () => {
  it("names the real place of an edit through a link, beside the path the Bot gave", async () => {
    const { host } = await render({ leadsTo: "/srv/shared/n\u202edm.exe" });
    expect(host.querySelector("[data-testid=approval-target]")!.textContent).toBe("notes/today.md");
    expect(host.querySelector("[data-testid=approval-leads-to]")!.textContent).toBe("A link in this path leads to /srv/shared/n⟦U+202E⟧dm.exe");
    await act(async () => root?.unmount());
    host.remove();
    const plain = await render();
    expect(plain.host.querySelector("[data-testid=approval-leads-to]")).toBeNull();
  });
  it("spells out a hidden character in the target", async () => {
    const { host } = await render({ row: { ...ROW, detail: "AG\u200bENTS.md" } as ApprovalRow });
    expect(host.querySelector("[data-testid=approval-target]")!.textContent).toBe("AG⟦U+200B⟧ENTS.md");
  });
});

describe("the docked approval's command (research 29 #11, T3 #26255 and #22566)", () => {
  const command = Array.from({ length: 30 }, (_, line) => `printf 'step ${line}: ${"x".repeat(60)}\\n' >> notes/log.md`).join(" &&\n");
  it("shows the whole command, selectable, scrolling after ~8 lines instead of being cut", async () => {
    const { host } = await render({ row: { ...ROW, requestKind: "command", detail: command, detailIsCommand: true } as ApprovalRow });
    const target = host.querySelector<HTMLElement>("[data-testid=approval-target]")!;
    expect(target.tagName).toBe("CODE");
    expect(target.textContent).toBe(command);
    expect(target.getAttribute("data-approval-detail")).toBe("complete");
    expect(target.className).toContain("max-h-40");
    expect(target.className).toContain("overflow-auto");
    expect(target.className).toContain("whitespace-pre-wrap");
    expect(target.className).not.toMatch(/line-clamp|truncate/);
    // Selectable and reachable by keyboard: not inside a button.
    expect(target.closest("button")).toBeNull();
    expect(target.tabIndex).toBe(0);
    expect(target.className).toContain("select-text");
    // On a phone, the dock's room (it shrinks with the keyboard) bounds it, so Deny and Allow once stay in view.
    expect(target.className).toContain("max-md:max-h-[min(10rem,max(3.75rem,calc(var(--dock-room,24rem)-12rem)))]");
  });

  it("masks a credential in what it shows and says View full request has the exact text", async () => {
    const secret = "curl -H 'Authorization: Bearer abcdefghijklmnop0123456789' https://api.example.test";
    const { host } = await render({ row: { ...ROW, requestKind: "command", detail: secret, detailIsCommand: true, request: { ...ROW.request, input: secret } } as ApprovalRow });
    const target = host.querySelector("[data-testid=approval-target]")!;
    expect(target.textContent).toBe("curl -H 'Authorization: [hidden: a bearer token]' https://api.example.test");
    // Nowhere on the card face: not in an attribute either.
    expect(host.querySelector("[data-testid=approval-card]")!.outerHTML).not.toContain("abcdefghijklmnop");
    expect(host.querySelector("[data-testid=approval-hidden]")!.textContent).toBe("A key in it is hidden here. View full request shows the exact text.");
    await act(async () => host.querySelector<HTMLElement>("button[data-testid=approval-view-request]")!.click());
    expect(host.querySelector("[data-testid=approval-input]")!.textContent).toBe(secret);
    await act(async () => root?.unmount());
    host.remove();
    const plain = await render();
    expect(plain.host.querySelector("[data-testid=approval-hidden]")).toBeNull();
  });

  it("masks the key in a rule's scope too, on the card and in ⋯", async () => {
    const secret = "curl -H 'Authorization: Bearer abcdefghijklmnop0123456789' https://api.example.test";
    const { host } = await render({ row: { ...ROW, requestKind: "command", detail: secret, detailIsCommand: true } as ApprovalRow, alwaysAllow: { exact: secret, label: "Always allow this command", onAlwaysAllow: async () => null } });
    await act(async () => host.querySelector<HTMLElement>("[data-testid=approval-more]")!.click());
    expect(document.body.innerHTML).not.toContain("abcdefghijklmnop");
    expect(document.querySelector("[data-testid=approval-always-allow]")!.getAttribute("title")).toContain("[hidden: a bearer token]");
  });

  it("sizes the ⋯ menu to its rows (MenuPopup width content), capped to the screen", async () => {
    const { host } = await render();
    await act(async () => host.querySelector<HTMLElement>("[data-testid=approval-more]")!.click());
    const popup = document.querySelector<HTMLElement>("[role=menu]")!;
    expect(popup.className).toContain("w-max");
    expect(popup.className).not.toContain("min-w-[min(10rem");
    expect(popup.className).toContain("max-w-[min(22rem,calc(100vw-2rem))]");
  });
});

describe("the docked approval in a full-access chat (research 29 #15, T3 #22546)", () => {
  it("says why it still asks: the provider's reason and Why am I being asked this? with the plain answer", async () => {
    const fullAccess = { why: "Full access skips approvals, but a rule in the agent's settings says to ask before this action, so it still asks.", reason: "Matched an ask rule: Bash(rm:*)" };
    const { host } = await render({ row: { ...ROW, fullAccess } as ApprovalRow });
    expect(host.querySelector("[data-testid=approval-full-access-reason]")!.textContent).toBe("Matched an ask rule: Bash(rm:*)");
    const why = host.querySelector<HTMLElement>("[data-testid=approval-full-access-why]")!;
    expect(why.textContent).toBe("Why am I being asked this?");
    expect(document.querySelector("[data-testid=approval-full-access-answer]")).toBeNull();
    await act(async () => why.click());
    expect(document.querySelector("[data-testid=approval-full-access-answer]")!.textContent).toBe(fullAccess.why);
    // Deny and Allow once are unchanged beside it.
    expect([...host.querySelectorAll("[data-decision]")].map((element) => element.getAttribute("data-decision"))).toEqual(["decline", "accept"]);
  });

  it("shows nothing of it on a chat that asks first anyway", async () => {
    const { host } = await render();
    expect(host.querySelector("[data-testid=approval-full-access]")).toBeNull();
  });
});

