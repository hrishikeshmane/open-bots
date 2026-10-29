// @vitest-environment jsdom
/**
 * bot-ui's DraftInput (T3 `ui/draft-input.tsx` + `useCommitOnBlur`, copies): a Settings text field
 * that commits once, on blur or Enter, never per keystroke, and not mid-composition.
 */
import { DraftInput } from "@open-bots/bot-ui/components/draft-input";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function Field(props: { readonly commits: string[] }) {
  const [value, setValue] = useState("Ana");
  return (
    <DraftInput
      aria-label="Your name"
      nativeInput
      onCommit={(next) => {
        props.commits.push(next);
        setValue(next);
      }}
      value={value}
    />
  );
}

function mount(commits: string[]): HTMLInputElement {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<Field commits={commits} />));
  return host.querySelector("input")!;
}

/** Types as React sees it (the native value setter, then an input event). */
function type(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("DraftInput", () => {
  it("commits once on blur, not per keystroke", () => {
    const commits: string[] = [];
    const input = mount(commits);
    act(() => input.focus());
    type(input, "Ann");
    type(input, "Anne");
    expect(commits).toEqual([]);
    expect(input.value).toBe("Anne");
    act(() => input.blur());
    expect(commits).toEqual(["Anne"]);
  });

  it("commits on Enter, and not while an IME composes", () => {
    const commits: string[] = [];
    const input = mount(commits);
    act(() => input.focus());
    type(input, "Ana M");
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", isComposing: true }));
    });
    expect(commits).toEqual([]);
    expect(document.activeElement).toBe(input);
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
    });
    expect(commits).toEqual(["Ana M"]);
  });

  it("commits nothing when the value didn't change", () => {
    const commits: string[] = [];
    const input = mount(commits);
    act(() => input.focus());
    type(input, "An");
    type(input, "Ana");
    act(() => input.blur());
    expect(commits).toEqual([]);
  });
});
