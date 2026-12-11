// @vitest-environment jsdom
/** A chat that opens focuses its message box, unless a docked question already took the focus (QA Q-10). */
import { afterEach, describe, expect, it } from "vite-plus/test";

import { focusComposerWhenReady } from "./composerFocus";

afterEach(() => document.body.replaceChildren());

describe("focusing the composer when a chat opens", () => {
  it("leaves the focus on a docked question's option, and otherwise takes it", () => {
    document.body.innerHTML = `<div data-testid="main-pane"><div data-testid="decision-dock"><button data-testid="question-option">A</button></div><textarea data-testid="composer-input"></textarea></div>`;
    const option = document.querySelector<HTMLElement>("[data-testid=question-option]")!;
    option.focus();
    focusComposerWhenReady()();
    expect(document.activeElement).toBe(option);
    option.blur();
    focusComposerWhenReady()();
    expect(document.activeElement).toBe(document.querySelector("[data-testid=composer-input]"));
  });
});
