// @vitest-environment jsdom
/**
 * The docked question (simplify-v04 change 5), one question at a time as T3's panel: a single-choice
 * tap moves on a beat later, Back keeps the picks (d8c8e24: every pick counts, however fast), the
 * last step sends them all; one question with one choice answers on a tap; free text answers.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { PendingUserInput } from "@open-bots/bot-ui/chat/PendingUserInput";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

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
async function render(row: QuestionRow, answer: (answers: Record<string, unknown>) => Promise<string | null> = async () => null) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const onAnswer = vi.fn(answer);
  await act(async () => root!.render(createElement(PendingUserInput, { row, onAnswer })));
  return { host: host!, onAnswer };
}
const submit = (scope: HTMLElement) => scope.querySelector<HTMLButtonElement>("[data-testid=question-submit]");
const step = (scope: HTMLElement) => scope.querySelector<HTMLElement>("[data-testid=question-card]")!.dataset.step;
const options = (scope: HTMLElement) => [...scope.querySelectorAll<HTMLElement>("[data-testid=question-option]")];
/** A tap on a single-choice option moves on a beat later (T3's auto-advance). */
async function tap(element: HTMLElement) {
  await act(async () => element.click());
  await act(async () => vi.advanceTimersByTime(400));
}

describe("the docked question", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("counts a long form (1/25) instead of a dot per question, which wraps on a phone", async () => {
    const { host } = await render(rowOf(Array.from({ length: 25 }, (_, index) => question(`Q${index + 1}`, ["Yes", "No"]))));
    const steps = host.querySelector("[data-testid=question-steps]")!;
    expect(steps.textContent).toBe("1/25");
    expect(steps.getAttribute("aria-label")).toBe("Question 1 of 25");
    await tap(options(host)[0]!);
    expect(host.querySelector("[data-testid=question-steps]")!.textContent).toBe("2/25");
  });

  it("asks one question at a time: a tap moves on, Back keeps the pick, the typed last answer sends them all", async () => {
    const { host, onAnswer } = await render(rowOf([question("Role", ["Plans your day"]), question("Updates", ["Short bullets", "A paragraph"]), question("Hours", [], { allowCustomAnswer: true })]));
    expect(host.querySelectorAll("fieldset")).toHaveLength(1);
    expect(host.querySelector("[data-testid=question-steps]")!.getAttribute("aria-label")).toBe("Question 1 of 3");
    // No "Required" labels and no Answer button while a tap finishes the step.
    expect(host.textContent).not.toContain("Required");
    expect(submit(host)).toBeNull();
    await tap(options(host)[0]!);
    expect(step(host)).toBe("1");
    await tap(options(host)[1]!);
    expect(step(host)).toBe("2");
    // Back to Updates: the pick is kept, and it doesn't bounce forward on its own.
    await act(async () => host.querySelector<HTMLElement>("[data-testid=question-back]")!.click());
    await act(async () => vi.advanceTimersByTime(400));
    expect(step(host)).toBe("1");
    expect(options(host).map((option) => option.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    // A revisited answer offers Next; a tap on the same choice moves on too.
    expect(submit(host)!.textContent).toBe("Next");
    await tap(options(host)[1]!);
    // The free-text last step: Send waits for an answer.
    expect(step(host)).toBe("2");
    expect(submit(host)!.textContent).toBe("Send");
    expect(submit(host)!.disabled).toBe(true);
    const input = host.querySelector<HTMLInputElement>("fieldset input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Weekdays 9–5");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(submit(host)!.disabled).toBe(false);
    await act(async () => submit(host)!.click());
    expect(onAnswer).toHaveBeenCalledWith({ Role: "Plans your day", Updates: "A paragraph", Hours: "Weekdays 9–5" });
  });

  it("says its progress as a count (1/2), not dots", async () => {
    const { host } = await render(rowOf([question("Venue", ["Lisbon", "Porto"]), question("Notes", [])]));
    expect(host.querySelector("[data-testid=question-steps]")!.textContent).toBe("1/2");
  });

  it("Enter on a focused option picks it, as a click does, and moves on; Enter on Back goes back", async () => {
    const { host } = await render(rowOf([question("Venue", ["Lisbon", "Porto"]), question("Notes", [])]));
    const enter = async (target: HTMLElement) => {
      target.focus();
      await act(async () => target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      await act(async () => vi.advanceTimersByTime(400));
    };
    await enter(options(host)[1]!);
    expect(step(host)).toBe("1");
    await enter(host.querySelector<HTMLElement>("[data-testid=question-back]")!);
    expect(step(host)).toBe("0");
    expect(options(host).map((option) => option.getAttribute("aria-checked"))).toEqual(["false", "true"]);
  });

  it("sends an optional last question left empty", async () => {
    const { host, onAnswer } = await render(rowOf([question("Venue", ["Lisbon"]), question("Notes", [], { required: false })]));
    await tap(options(host)[0]!);
    expect(step(host)).toBe("1");
    expect(submit(host)!.disabled).toBe(false);
    await act(async () => submit(host)!.click());
    expect(onAnswer).toHaveBeenCalledWith({ Venue: "Lisbon", Notes: "" });
  });

  it("keeps its Send label for a quick answer, and says Sending… only once it is slow", async () => {
    let finish = (_failure: string | null) => {};
    const { host } = await render(rowOf([question("Venue", ["Lisbon"]), question("Notes", [], { required: false })]), () => new Promise<string | null>((resolve) => (finish = resolve)));
    await tap(options(host)[0]!);
    await act(async () => submit(host)!.click());
    expect(submit(host)!.textContent).toBe("Send");
    await act(async () => vi.advanceTimersByTime(600));
    expect(submit(host)!.textContent).toBe("Sending…");
    await act(async () => finish(null));
  });

  it("answers one question with one choice on a tap", async () => {
    const { host, onAnswer } = await render(rowOf([question("Venue", ["Lisbon", "Porto"], { allowCustomAnswer: false })]));
    expect(submit(host)).toBeNull();
    expect(host.querySelector("[data-testid=question-steps]")).toBeNull();
    await tap(options(host)[0]!);
    expect(onAnswer).toHaveBeenCalledWith({ Venue: "Lisbon" });
  });

  it("leads each option with its lettered key as its mark; a checkbox only when several can be picked", async () => {
    const { host } = await render(rowOf([question("Venue", ["Lisbon", "Porto"]), question("Snacks", ["Tea", "Cake", "Fruit"], { multiSelect: true })]));
    // Pick one: the row itself is the radio (no nested input), and no radio circle or checkbox is drawn.
    expect(options(host).map((option) => option.getAttribute("role"))).toEqual(["radio", "radio"]);
    expect(host.querySelectorAll("fieldset [data-slot=checkbox]")).toHaveLength(0);
    expect(options(host).map((option) => option.firstElementChild!.textContent)).toEqual(["A", "B"]);
    await tap(options(host)[0]!);
    const snacks = host.querySelector("fieldset")!;
    expect(snacks.querySelectorAll("[data-testid=question-option] [data-slot=checkbox]")).toHaveLength(3);
    expect([...snacks.querySelectorAll("[data-testid=question-key]")].map((key) => [key.tagName, key.textContent])).toEqual([
      ["KBD", "A"],
      ["KBD", "B"],
      ["KBD", "C"],
    ]);
    // A screen reader reads the option, not its key ("Tea", never "Tea A").
    expect(snacks.querySelector("[data-testid=question-key]")!.closest("[aria-hidden=true]")).not.toBeNull();
    // The key leads the row, the label follows, the checkbox ends it.
    const option = snacks.querySelector("[data-testid=question-option]")!;
    expect(option.firstElementChild!.querySelector("kbd")?.textContent).toBe("A");
    expect(option.children[1]!.textContent).toBe("Tea");
    expect(option.lastElementChild!.querySelector("[data-slot=checkbox]")).not.toBeNull();
  });

  it("checks what you pick: the picked row at full contrast, the others dimmed; several choices need Send", async () => {
    const { host, onAnswer } = await render(rowOf([question("Snacks", ["Tea", "Cake"], { multiSelect: true, allowCustomAnswer: false })]));
    const tea = options(host)[0]!;
    expect(tea.getAttribute("aria-checked")).toBe("false");
    expect(tea.className).toContain("text-foreground/70");
    expect(tea.querySelector("[data-slot=checkbox]")!.hasAttribute("data-unchecked")).toBe(true);
    await tap(tea);
    expect(tea.getAttribute("aria-checked")).toBe("true");
    expect(tea.className).not.toContain("text-foreground/70");
    expect(tea.querySelector("[data-slot=checkbox]")!.hasAttribute("data-checked")).toBe(true);
    // Picking many never sends by itself.
    expect(onAnswer).not.toHaveBeenCalled();
    await act(async () => submit(host)!.click());
    expect(onAnswer).toHaveBeenCalledWith({ Snacks: ["Tea"] });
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
