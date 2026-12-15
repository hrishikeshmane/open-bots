// @vitest-environment jsdom
/**
 * One primary shape (D142.3): every filled button is a pill, decided once in theme.css and never by
 * a screen. jsdom draws no Tailwind, so each button is rendered as a screen renders it and asked
 * whether theme.css's pill rule picks it: filled ones (Save, Connect Claude, a red Delete, a dialog
 * opened from a filled button) yes, quiet ones (ghost, outline, secondary) no.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { ChatCardButton } from "../chat/ChatCard";
import { Button } from "../components/button";
import { Dialog, DialogTrigger } from "../components/dialog";
import { Group } from "../components/group";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "theme.css"), "utf8");

/** The top-level rule that rounds a filled button: its selector and its body, nested rules included. */
function pillRule(): { readonly selector: string; readonly body: string } {
  const at = css.indexOf("border-radius: 9999px;");
  expect(at, "theme.css has no rule that makes a button a pill").toBeGreaterThan(-1);
  const open = css.lastIndexOf("{", at);
  const start = css.lastIndexOf("}", open) + 1;
  const selector = css.slice(start, open).replace(/\/\*[\s\S]*?\*\//g, "").trim();
  let depth = 0;
  let end = open;
  for (; end < css.length; end += 1) {
    if (css[end] === "{") depth += 1;
    if (css[end] === "}" && --depth === 0) break;
  }
  return { selector, body: css.slice(open + 1, end) };
}

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

function rendered(element: ReactElement): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(element));
  const button = host.querySelector<HTMLElement>("button,a");
  expect(button).not.toBeNull();
  return button!;
}

describe("one primary button shape", () => {
  const FILLED: ReadonlyArray<readonly [string, () => ReactElement]> = [
    ["Button (Save, Connect Claude)", () => <Button>Save</Button>],
    ["Button size lg", () => <Button size="lg">Connect Claude</Button>],
    ["Button destructive (Delete)", () => <Button variant="destructive">Delete</Button>],
    ["Button as a link", () => <Button render={<a href="/x" />}>Open</Button>],
    ["a dialog's trigger drawn by a filled Button", () => (
      <Dialog>
        <DialogTrigger render={<Button />}>New routine</DialogTrigger>
      </Dialog>
    )],
    ["a chat card's primary", () => <ChatCardButton tone="primary">Allow once</ChatCardButton>],
  ];
  const QUIET: ReadonlyArray<readonly [string, () => ReactElement]> = [
    ["ghost", () => <Button variant="ghost">Cancel</Button>],
    ["outline", () => <Button variant="outline">Details</Button>],
    ["secondary", () => <Button variant="secondary">Later</Button>],
    ["destructive-outline", () => <Button variant="destructive-outline">Remove</Button>],
    ["ghost-destructive", () => <Button variant="ghost-destructive">Remove</Button>],
    ["a filled Button a screen made quiet", () => <Button className="bg-control">Not now</Button>],
    ["a chat card's secondary", () => <ChatCardButton>Deny</ChatCardButton>],
    ["filled one joined to its neighbour in a Group (keeps the Group's square inner edges)", () => (
      <Group>
        <Button>Run now</Button>
        <Button>Schedule</Button>
      </Group>
    )],
  ];

  it.each(FILLED)("draws %s as a pill", (_name, make) => {
    expect(rendered(make()).matches(pillRule().selector)).toBe(true);
  });

  it.each(QUIET)("leaves a %s button's shape alone", (_name, make) => {
    expect(rendered(make()).matches(pillRule().selector)).toBe(false);
  });

  /** The rule for a filled pill's neighbours: the one whose comment says so, after the pill rule. */
  function neighbourRule(): string {
    const at = css.indexOf("A filled pill's neighbours follow it");
    expect(at, "theme.css has no rule for a filled pill's neighbours").toBeGreaterThan(-1);
    const close = css.indexOf("*/", at) + 2;
    return css.slice(close, css.indexOf("{", close)).trim();
  }
  function row(element: ReactElement): ReadonlyArray<HTMLElement> {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(element));
    return [...host.querySelectorAll<HTMLElement>("button")];
  }

  it("a row of buttons never mixes two shapes: a filled pill's neighbours, before or after it, are pills too", () => {
    const [keep, discard] = row(
      <div>
        <Button variant="outline">Keep editing</Button>
        <Button variant="destructive">Discard</Button>
      </div>,
    );
    expect(discard!.matches(pillRule().selector)).toBe(true);
    expect(keep!.matches(neighbourRule())).toBe(true);
    const [, cancel] = row(
      <div>
        <Button>Save</Button>
        <Button variant="ghost">Cancel</Button>
      </div>,
    );
    expect(cancel!.matches(neighbourRule())).toBe(true);
  });

  it("a dialog's footer that holds a filled pill: its other buttons are pills too, in their own group", () => {
    const buttons = row(
      <div data-slot="dialog-footer">
        <div>
          <Button variant="destructive-outline">Delete</Button>
          <Button variant="outline">Run now</Button>
        </div>
        <Button>Save</Button>
      </div>,
    );
    expect(buttons.slice(0, 2).map((button) => button.matches(neighbourRule()))).toEqual([true, true]);
    const quiet = row(
      <div data-slot="dialog-footer">
        <div>
          <Button variant="outline">Close</Button>
        </div>
        <Button variant="ghost">Help</Button>
      </div>,
    );
    expect(quiet.map((button) => button.matches(neighbourRule()))).toEqual([false, false]);
  });

  it("a quiet button with no filled one beside it, or in a Group, keeps T3's corners", () => {
    const [details, later] = row(
      <div>
        <Button variant="outline">Details</Button>
        <Button variant="ghost">Later</Button>
      </div>,
    );
    expect(details!.matches(neighbourRule())).toBe(false);
    expect(later!.matches(neighbourRule())).toBe(false);
    const grouped = row(
      <Group>
        <Button variant="outline">Run now</Button>
        <Button>Schedule</Button>
      </Group>,
    );
    expect(grouped[0]!.matches(neighbourRule())).toBe(false);
  });

  it("rounds the inner edge too and draws the keyboard ring outside the pill", () => {
    const { body } = pillRule();
    expect(body).toMatch(/&::before\s*\{\s*border-radius:\s*9999px;/);
    expect(body).toMatch(/&:focus-visible\s*\{\s*outline:\s*2px solid var\(--ring\);\s*outline-offset:\s*2px;/);
  });
});
