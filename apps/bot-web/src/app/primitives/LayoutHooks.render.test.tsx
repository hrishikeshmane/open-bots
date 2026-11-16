// @vitest-environment jsdom
/**
 * bot-ui's useStableCallback and MiddleTruncate copies at T3 9e09926d97 (bumped from 88d104a35f; the
 * vendored history is squashed, so no PR numbers), in a DOM: the stable callback is updated in an
 * insertion effect, so a child's layout effect already calls this render's function; and
 * MiddleTruncate fits its head (`data-overflow`, a clip after the last whole character, the tail
 * slid over the slack) in a microtask after the commit, and refits when the head changes at the same size. jsdom has no layout, so
 * widths are stubbed: 10px a character in a 95px head.
 */
import { MiddleTruncate } from "@open-bots/bot-ui/components/middle-truncate";
import { useStableCallback } from "@open-bots/bot-ui/hooks/useStableCallback";
import { act, type ReactNode, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function render(node: ReactNode) {
  if (!root) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  act(() => root!.render(node));
}

describe("useStableCallback", () => {
  const seen: number[] = [];
  const identities = new Set<unknown>();

  // `value` makes the Child render each time: with only the stable `read`, the compiler would skip it.
  function Child(props: { readonly read: () => number; readonly value: number }) {
    useLayoutEffect(() => {
      seen.push(props.read());
    });
    return null;
  }

  function Parent(props: { readonly value: number }) {
    const read = useStableCallback(() => props.value);
    identities.add(read);
    return <Child read={read} value={props.value} />;
  }

  it("gives a child's layout effect this render's function, with one identity", () => {
    seen.length = 0;
    identities.clear();
    render(<Parent value={1} />);
    render(<Parent value={2} />);
    render(<Parent value={3} />);
    expect(seen).toEqual([1, 2, 3]);
    expect(identities.size).toBe(1);
  });
});

describe("MiddleTruncate fit", () => {
  const CHAR = 10;
  const HEAD = 95;
  let overflowing = true;
  const restore: Array<() => void> = [];

  const stub = <T extends object>(target: T, key: string, descriptor: PropertyDescriptor) => {
    const previous = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, ...descriptor });
    restore.push(() => (previous ? Object.defineProperty(target, key, previous) : delete (target as Record<string, unknown>)[key]));
  };

  beforeEach(() => {
    overflowing = true;
    stub(HTMLElement.prototype, "clientWidth", { get: () => HEAD });
    stub(HTMLElement.prototype, "scrollWidth", { get: () => (overflowing ? HEAD * 2 : HEAD) });
    stub(Range.prototype, "getBoundingClientRect", {
      value(this: Range) {
        return { left: 0, right: this.endOffset * CHAR, top: 0, bottom: 0, width: this.endOffset * CHAR, height: 0, x: 0, y: 0 };
      },
    });
  });
  afterEach(() => {
    while (restore.length) restore.pop()!();
  });

  const head = () => host!.querySelector<HTMLElement>("span > span.peer")!;
  const tail = () => head().nextElementSibling as HTMLElement;
  // Heads fit together in a microtask after the commit (still before paint).
  const fitted = () => Promise.resolve();

  it("marks an overflowing head, clips the partial glyph and slides the tail over the slack", async () => {
    render(<MiddleTruncate value="open-bots-state-machine" />);
    await fitted();
    expect(head().textContent).toBe("open-bots-state-");
    expect(head().hasAttribute("data-overflow")).toBe(true);
    // 9 whole characters fit (90px of 95), leaving 5px of slack.
    expect(head().style.clipPath).toBe("inset(-0.25em 5px -0.25em 0)");
    expect(tail().style.translate).toBe("-5px 0");
  });

  it("refits a new head at the same size", async () => {
    render(<MiddleTruncate value="open-bots-state-machine" />);
    await fitted();
    expect(head().hasAttribute("data-overflow")).toBe(true);
    overflowing = false;
    render(<MiddleTruncate value="open-bots-other-machine" />);
    await fitted();
    expect(head().textContent).toBe("open-bots-other-");
    expect(head().hasAttribute("data-overflow")).toBe(false);
    expect(head().style.clipPath).toBe("");
    expect(tail().style.translate).toBe("");
  });
});
