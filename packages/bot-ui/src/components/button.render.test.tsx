// @vitest-environment jsdom
/**
 * A Button whose action is under way keeps the keyboard focus and takes no second press.
 *
 * Two of the browser's rules are written out here, because jsdom has neither:
 * - Chrome takes the focus off an element that stops being focusable (a button turned `disabled`),
 *   and the next Tab starts again at the top of the page (HTML's "focus fixup").
 * - Enter or Space on a focused button presses it (a click), unless its keydown was prevented or
 *   the button is disabled.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { Button } from "./button";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

/** The browser's focus fixup: a focused element that can't be focused any more loses the focus. */
function focusFixup() {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLButtonElement) || !focused.disabled) return;
  // jsdom's blur() skips an element that can't be focused: lift `disabled` for the moment it takes.
  focused.disabled = false;
  focused.blur();
  focused.disabled = true;
}

/** A key on the focused element as the browser runs it: keydown, then the press unless prevented. */
function pressKey(key: "Enter" | " ") {
  const target = document.activeElement as HTMLElement;
  const down = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key });
  const pressed = target.dispatchEvent(down);
  if (pressed && target instanceof HTMLButtonElement && !target.disabled) target.click();
  target.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, cancelable: true, key }));
}

/**
 * A form's Save as the app's pages draw one: busy while its action runs, then off when there is
 * nothing left to save (`disabled`), or ready again when it was refused.
 */
function SaveForm(props: { readonly saved: Array<string>; readonly finish: { current: ((outcome: "saved" | "refused") => void) | null }; readonly via: "busy" | "disabled" }) {
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(true);
  props.finish.current = (outcome) => {
    setSaving(false);
    if (outcome === "saved") setDirty(false);
  };
  const run = () => {
    props.saved.push(`save ${props.saved.length + 1}`);
    setSaving(true);
  };
  const state = props.via === "busy" ? { busy: saving, disabled: !dirty } : { disabled: saving || !dirty };
  return (
    <div>
      <Button data-testid="save" onClick={run} {...state}>
        {saving ? "Saving…" : "Save"}
      </Button>
      <button data-testid="next" type="button">
        Next
      </button>
    </div>
  );
}

async function renderSave(via: "busy" | "disabled" = "busy") {
  const saved: Array<string> = [];
  const finish: { current: ((outcome: "saved" | "refused") => void) | null } = { current: null };
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<SaveForm finish={finish} saved={saved} via={via} />));
  const save = document.querySelector<HTMLButtonElement>("[data-testid=save]")!;
  return { saved, save, finish: (outcome: "saved" | "refused") => act(async () => finish.current!(outcome)) };
}

/** What theme.css's `disabled` variant (`disabled:` in every class) picks, as a selector for `matches`. */
function disabledVariant(): string {
  const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../styles/theme.css"), "utf8");
  const found = /@custom-variant disabled \((.*)\);/.exec(css);
  expect(found, "theme.css overrides no `disabled` variant").not.toBeNull();
  return found![1]!.replace(/^&/, "*");
}

describe("a busy Button", () => {
  it("is drawn by every `disabled:` style, as a disabled Button is; a plain aria-disabled element is not", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <>
          <Button busy data-testid="busy">
            Saving…
          </Button>
          <Button data-testid="off" disabled>
            Save
          </Button>
          <Button data-testid="on">Save</Button>
          <div aria-disabled="true" data-testid="row" />
        </>,
      ),
    );
    const variant = disabledVariant();
    const pick = (id: string) => document.querySelector(`[data-testid=${id}]`)!.matches(variant);
    expect([pick("busy"), pick("off"), pick("on"), pick("row")]).toEqual([true, true, false, false]);
  });

  it("keeps the focus while its action runs and reads as off", async () => {
    const { save } = await renderSave();
    save.focus();
    await act(async () => save.click());
    focusFixup();
    expect(document.activeElement).toBe(save);
    expect(save.disabled).toBe(false);
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(save.getAttribute("aria-busy")).toBe("true");
    expect(save.textContent).toBe("Saving…");
    // Drawn as a disabled one: theme.css's `disabled` variant, and the shadow the variants drop.
    expect(save.className.split(" ")).toContain("shadow-none");
  });

  it("takes no click and no Enter or Space while busy", async () => {
    const { saved, save } = await renderSave();
    save.focus();
    await act(async () => save.click());
    expect(saved).toEqual(["save 1"]);
    await act(async () => save.click());
    await act(async () => pressKey("Enter"));
    await act(async () => pressKey(" "));
    expect(saved).toEqual(["save 1"]);
  });

  it("counts two quick presses as one: the first, before it turned busy", async () => {
    const { saved, save } = await renderSave();
    save.focus();
    // A double click is two clicks, each its own task: React draws the first one's busy (a
    // discrete event's update is drawn before the next task) before the second lands.
    await act(async () => save.click());
    await act(async () => save.click());
    expect(saved).toEqual(["save 1"]);
  });

  it("keeps the focus when it turns off with nothing left to do, until the focus moves on", async () => {
    const { save, finish } = await renderSave();
    save.focus();
    await act(async () => save.click());
    await finish("saved");
    focusFixup();
    expect(document.activeElement).toBe(save);
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(save.hasAttribute("aria-busy")).toBe(false);
    // The focus moves on (Tab): then it is plainly disabled, out of the tab order.
    const next = document.querySelector<HTMLButtonElement>("[data-testid=next]")!;
    await act(async () => next.focus());
    expect(save.disabled).toBe(true);
    expect(save.hasAttribute("aria-disabled")).toBe(false);
  });

  it("is ready again, focused, when its action was refused", async () => {
    const { saved, save, finish } = await renderSave();
    save.focus();
    await act(async () => save.click());
    await finish("refused");
    expect(document.activeElement).toBe(save);
    expect(save.hasAttribute("aria-disabled")).toBe(false);
    await act(async () => pressKey("Enter"));
    expect(saved).toEqual(["save 1", "save 2"]);
  });

  it("keeps the focus when a page turns it off with `disabled` while it has the focus", async () => {
    const { saved, save } = await renderSave("disabled");
    save.focus();
    await act(async () => save.click());
    focusFixup();
    expect(document.activeElement).toBe(save);
    await act(async () => pressKey("Enter"));
    expect(saved).toEqual(["save 1"]);
  });

  it("is plainly disabled when it starts off and never had the focus", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(
        <Button data-testid="off" disabled>
          Save
        </Button>,
      ));
    const off = document.querySelector<HTMLButtonElement>("[data-testid=off]")!;
    expect(off.disabled).toBe(true);
    expect(off.hasAttribute("aria-disabled")).toBe(false);
  });

  it("tells its caller's key and pointer handlers nothing while busy", async () => {
    const heard: Array<string> = [];
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <Button
          busy
          data-testid="busy"
          onKeyDown={() => heard.push("keydown")}
          onKeyUp={() => heard.push("keyup")}
          onMouseDown={() => heard.push("mousedown")}
          onPointerDown={() => heard.push("pointerdown")}
        >
          Saving…
        </Button>,
      ),
    );
    const busy = document.querySelector<HTMLButtonElement>("[data-testid=busy]")!;
    busy.focus();
    await act(async () => pressKey("Enter"));
    await act(async () => void busy.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    await act(async () => void busy.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(heard).toEqual([]);
    expect(document.activeElement).toBe(busy);
  });

  it("submits no form while busy", async () => {
    const submitted: Array<string> = [];
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submitted.push("submit");
          }}
        >
          <Button busy data-testid="create" type="submit">
            Creating…
          </Button>
        </form>,
      ),
    );
    const create = document.querySelector<HTMLButtonElement>("[data-testid=create]")!;
    create.focus();
    await act(async () => create.click());
    await act(async () => pressKey("Enter"));
    expect(submitted).toEqual([]);
    expect(document.activeElement).toBe(create);
  });
});
