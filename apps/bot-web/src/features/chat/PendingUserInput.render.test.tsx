// @vitest-environment jsdom
/**
 * The docked question (simplify-v04 change 5): picks in several questions all count, however fast
 * they come (d8c8e24: two picks before a render kept only the last, so Answer stayed off and the
 * intro couldn't be answered); one question with one choice answers on a tap; free text answers.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { PendingUserInput } from "@open-bots/bot-ui/chat/PendingUserInput";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
// Base UI's scroll area waits on animations jsdom does not have.
Element.prototype.getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type QuestionRow = Extract<BotFeedRow, { kind: "question" }>;
const question = (id: string, options: ReadonlyArray<string>, extra: Record<string, unknown> = {}) => ({ id, header: id, question: `${id}?`, options: options.map((label) => ({ label, value: label, description: null })), multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null, ...extra });
const rowOf = (questions: ReadonlyArray<ReturnType<typeof question>>) =>
  ({ kind: "question", key: "request:q1", answerable: true, header: null, continues: false, request: { requestId: "q1", questions, live: true, dismissible: false, createdAt: "2026-10-18T09:00:00Z" } }) as unknown as QuestionRow;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});
async function render(row: QuestionRow) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const onAnswer = vi.fn(async (_answers: Record<string, unknown>) => null);
  await act(async () => root!.render(createElement(PendingUserInput, { row, onAnswer })));
  return { host: host!, onAnswer };
}
const submit = (scope: HTMLElement) => scope.querySelector<HTMLButtonElement>("[data-testid=question-submit]")!;

describe("the docked question", () => {
  it("counts picks in three questions made in one go, and the typed answer: Answer works", async () => {
    const { host, onAnswer } = await render(rowOf([question("Role", ["Plans your day"]), question("Updates", ["Short bullets"]), question("Hours", [], { allowCustomAnswer: true })]));
    expect(submit(host).disabled).toBe(true);
    await act(async () => {
      for (const set of host.querySelectorAll("fieldset")) set.querySelector<HTMLElement>("[data-testid=question-option]")?.click();
    });
    const input = host.querySelector<HTMLInputElement>("fieldset:nth-of-type(3) input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Weekdays 9–5");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(submit(host).disabled).toBe(false);
    await act(async () => submit(host).click());
    expect(onAnswer).toHaveBeenCalledWith({ Role: "Plans your day", Updates: "Short bullets", Hours: "Weekdays 9–5" });
  });

  it("answers one question with one choice on a tap", async () => {
    const { host, onAnswer } = await render(rowOf([question("Venue", ["Lisbon", "Porto"], { allowCustomAnswer: false })]));
    expect(submit(host)).toBeNull();
    await act(async () => host.querySelector<HTMLElement>("[data-testid=question-option]")!.click());
    expect(onAnswer).toHaveBeenCalledWith({ Venue: "Lisbon" });
  });

  it("leads each option with a radio (pick one) or a checkbox (pick many) and ends it with its key", async () => {
    const { host } = await render(rowOf([question("Venue", ["Lisbon", "Porto"]), question("Snacks", ["Tea", "Cake", "Fruit"], { multiSelect: true })]));
    const [venue, snacks] = [...host.querySelectorAll("fieldset")];
    // A radio is the row itself (role radio, not a nested input); a checkbox is T3's CheckboxMark.
    expect([...venue!.querySelectorAll("[data-testid=question-option]")].map((option) => option.getAttribute("role"))).toEqual(["radio", "radio"]);
    expect(venue!.querySelectorAll("[data-slot=checkbox]")).toHaveLength(0);
    expect(snacks!.querySelectorAll("[data-testid=question-option] [data-slot=checkbox]")).toHaveLength(3);
    expect([...snacks!.querySelectorAll("[data-testid=question-key]")].map((key) => [key.tagName, key.textContent])).toEqual([
      ["KBD", "A"],
      ["KBD", "B"],
      ["KBD", "C"],
    ]);
    // A screen reader reads the option, not its key ("Tea", never "Tea A").
    expect(snacks!.querySelector("[data-testid=question-key]")!.closest("[aria-hidden=true]")).not.toBeNull();
    // The key is the row's last part, after the label (aligned in its own column).
    const option = snacks!.querySelector("[data-testid=question-option]")!;
    expect(option.lastElementChild!.querySelector("kbd")).not.toBeNull();
    expect(option.firstElementChild!.getAttribute("data-testid")).toBe("question-mark");
    // The old hint line is gone: each key sits beside its option.
    expect(host.textContent).not.toContain("to pick");
  });

  it("checks what you pick: the picked row at full contrast, the others dimmed", async () => {
    const { host } = await render(rowOf([question("Snacks", ["Tea", "Cake"], { multiSelect: true }), question("Venue", ["Lisbon"])]));
    const tea = host.querySelector<HTMLElement>("fieldset [data-testid=question-option]")!;
    expect(tea.getAttribute("aria-checked")).toBe("false");
    expect(tea.className).toContain("text-foreground/70");
    expect(tea.querySelector("[data-slot=checkbox]")!.hasAttribute("data-unchecked")).toBe(true);
    await act(async () => tea.click());
    expect(tea.getAttribute("aria-checked")).toBe("true");
    expect(tea.className).not.toContain("text-foreground/70");
    expect(tea.querySelector("[data-slot=checkbox]")!.hasAttribute("data-checked")).toBe(true);
    const lisbon = host.querySelector<HTMLElement>("fieldset:nth-of-type(2) [data-testid=question-option]")!;
    await act(async () => lisbon.click());
    expect(lisbon.querySelector("[data-checked]")).not.toBeNull();
  });

  it("folded, the header reads title · question", async () => {
    const { host } = await render(rowOf([question("Venue", ["Lisbon", "Porto"])]));
    await act(async () => host.querySelector<HTMLElement>("[data-pending-user-input-toggle]")!.click());
    const toggle = host.querySelector("[data-pending-user-input-toggle]")!;
    expect(toggle.getAttribute("data-pending-user-input-toggle")).toBe("collapsed");
    expect(toggle.querySelector("[data-slot=composer-banner-separator]")).not.toBeNull();
    expect(toggle.textContent).toContain("Venue·Venue?");
  });
});
