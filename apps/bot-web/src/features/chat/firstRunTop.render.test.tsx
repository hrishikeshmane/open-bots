// @vitest-environment jsdom
/**
 * A chat that is only the scripted hello reads from its top (firstRunTop.ts, QA a-07): on a short
 * phone the feed's bottom-follow put "Hi, I'm OpenBot" above the view. The scroller is a stand-in
 * with the scroll jsdom doesn't do: content 760 high in a 667 view, the hello its first row.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { onlyFirstRun, useFirstRunTop } from "./firstRunTop";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bubble = (id: "hello" | "noticed"): BotFeedRow => ({ kind: "first-run", key: `first-run:${id}`, bubble: { id, text: id }, entrance: false, header: null, continues: id !== "hello" }) as BotFeedRow;
const HELLO = [bubble("hello"), bubble("noticed")];
const MESSAGE = { kind: "user", key: "m1" } as unknown as BotFeedRow;

/** A scroller at the bottom of 760px of content in a 667px view (scrollTop 93), its content gliding there (the follow's glide). */
const glides: Array<{ cancelled: boolean }> = [];
function scroller() {
  const element = document.createElement("div");
  let top = 93;
  Object.defineProperty(element, "scrollTop", { get: () => top, set: (value: number) => void (top = value), configurable: true });
  const content = document.createElement("div");
  const glide = { cancelled: false };
  glides.push(glide);
  content.getAnimations = () => [{ cancel: () => void (glide.cancelled = true) } as unknown as Animation];
  const first = document.createElement("div");
  first.dataset.rowKey = "first-run:hello";
  content.append(first);
  element.append(content);
  document.body.append(element);
  return element;
}

let root: Root | null = null;
const made: Array<HTMLElement> = [];
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  for (const element of made.splice(0)) element.remove();
  glides.length = 0;
});

function mount(element: HTMLElement, initial: { rows: ReadonlyArray<BotFeedRow>; ready: boolean; following?: boolean }) {
  const host = document.createElement("div");
  made.push(host, element);
  document.body.append(host);
  root = createRoot(host);
  const state = { away: 0, following: initial.following ?? true };
  function Probe(props: { readonly rows: ReadonlyArray<BotFeedRow>; readonly ready: boolean }) {
    useFirstRunTop({ scroller: { current: element }, rows: props.rows, ready: props.ready, following: () => state.following, away: () => void ((state.away += 1), (state.following = false)) });
    return null;
  }
  const render = (rows: ReadonlyArray<BotFeedRow>, ready: boolean) => act(() => root!.render(createElement(Probe, { rows, ready })));
  render(initial.rows, initial.ready);
  return { state, render };
}

describe("a chat that is only the hello", () => {
  it("knows its rows are only the hello", () => {
    expect(onlyFirstRun(HELLO)).toBe(true);
    expect(onlyFirstRun([...HELLO, MESSAGE])).toBe(false);
    expect(onlyFirstRun([])).toBe(false);
  });

  it("opens with the hello in view, not scrolled past it, and stops following the bottom", () => {
    const element = scroller();
    const { state } = mount(element, { rows: HELLO, ready: true });
    expect(element.scrollTop).toBe(0);
    expect(state.away).toBe(1);
    // The glide toward the bottom ends: the hello isn't drawn from below first.
    expect(glides.at(-1)!.cancelled).toBe(true);
  });

  it("leaves a chat with messages, one not in sync yet, and a reader who scrolled, where they are", () => {
    for (const setup of [{ rows: [...HELLO, MESSAGE], ready: true }, { rows: HELLO, ready: false }, { rows: HELLO, ready: true, following: false }]) {
      const element = scroller();
      const { state } = mount(element, setup);
      expect(element.scrollTop).toBe(93);
      expect(state.away).toBe(0);
      act(() => root?.unmount());
      root = null;
    }
  });

  it("acts when its rows change, never again on the same rows: a reader who scrolled down keeps their place", () => {
    const element = scroller();
    const { state, render } = mount(element, { rows: HELLO.slice(0, 1), ready: true });
    render(HELLO, true);
    expect(element.scrollTop).toBe(0);
    // The reader scrolls down to the rest; the feed follows the bottom again there.
    element.scrollTop = 93;
    state.following = true;
    render(HELLO, true);
    expect(element.scrollTop).toBe(93);
  });

  it("waits for the chat to be in sync, then opens at the hello", () => {
    const element = scroller();
    const { render } = mount(element, { rows: HELLO, ready: false });
    expect(element.scrollTop).toBe(93);
    render(HELLO, true);
    expect(element.scrollTop).toBe(0);
  });
});
