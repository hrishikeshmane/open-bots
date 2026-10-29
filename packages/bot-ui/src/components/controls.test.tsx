/**
 * bot-ui's small control copies at T3 9e09926d97 (bumped from 88d104a35f; the vendored history is
 * squashed, so no PR numbers): InlineButton's quieter picker tone, the new CheckboxMark, Select's
 * larger chevron, CollapsibleSectionHeader's tones, rule and collapsed chevron, CommandFooter's top
 * border, and toastHelpers without `hiddenToastActionProps`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { InlineButton } from "./button";
import { Checkbox, CheckboxMark } from "./checkbox";
import { CollapsibleSectionHeader } from "./collapsible-section-header";
import { CommandFooter } from "./command";
import { Select, SelectButton, SelectTrigger } from "./select";
import * as toastHelpers from "./toastHelpers";

const classes = (html: string, pattern: RegExp) => (pattern.exec(html)?.[1] ?? "").split(" ");

describe("InlineButton picker tone", () => {
  it("is plain text that underlines only while its popup is open", () => {
    const cls = classes(renderToStaticMarkup(<InlineButton tone="picker">Sonnet</InlineButton>), /class="([^"]*)"/);
    expect(cls).toEqual(expect.arrayContaining(["gap-1", "decoration-from-font", "underline-offset-4", "data-popup-open:underline"]));
    expect(cls).not.toContain("gap-1.5");
    expect(cls).not.toContain("decoration-dotted");
    expect(cls).not.toContain("hover:decoration-solid");
  });
});

describe("CheckboxMark", () => {
  it("draws a checked box with the Checkbox's classes and no input", () => {
    const mark = renderToStaticMarkup(<CheckboxMark checked />);
    expect(mark).toMatch(/^<span aria-hidden="true" class="[^"]*" data-slot="checkbox" data-checked="">/);
    expect(mark).toMatch(/data-slot="checkbox-indicator" data-checked=""/);
    expect(mark).toContain('d="M5.252 12.7 10.2 18.63 18.748 5.37"');
    expect(mark).not.toContain("<input");
    expect(mark).not.toContain(' data-unchecked=""');

    // The same root classes as a real Checkbox (its first class attribute).
    const rootClass = (html: string) => /class="([^"]*)"/.exec(html)?.[1];
    expect(rootClass(mark)).toBe(rootClass(renderToStaticMarkup(<Checkbox />)));
  });

  it("marks both parts unchecked when not checked", () => {
    const mark = renderToStaticMarkup(<CheckboxMark checked={false} />);
    expect(mark.match(/data-unchecked=""/g)).toHaveLength(2);
    expect(mark).not.toContain(' data-checked=""');
  });
});

describe("Select chevrons", () => {
  const chevron = (html: string) => classes(html, /<svg[^>]*class="([^"]*)"/);

  it("are size-3.5 at 70% on the trigger", () => {
    const cls = chevron(
      renderToStaticMarkup(
        <Select>
          <SelectTrigger>Pick</SelectTrigger>
        </Select>,
      ),
    );
    expect(cls).toEqual(expect.arrayContaining(["size-3.5", "opacity-70"]));
    expect(cls).not.toContain("size-3");
    expect(cls).not.toContain("opacity-50");
  });

  it("are size-3.5 at 70% on the plain button", () => {
    const cls = chevron(renderToStaticMarkup(<SelectButton>Pick</SelectButton>));
    expect(cls).toEqual(expect.arrayContaining(["size-3.5", "opacity-70", "shrink-0"]));
    expect(cls).not.toContain("opacity-50");
  });
});

describe("CollapsibleSectionHeader", () => {
  const header = (props: { readonly expanded: boolean; readonly accessory?: React.ReactNode }) =>
    renderToStaticMarkup(
      <CollapsibleSectionHeader {...props} tone="muted">
        Chats
      </CollapsibleSectionHeader>,
    );
  const rule = (html: string) => classes(html, /<span aria-hidden="true" class="([^"]*)"/);

  it("turns the chevron a quarter when collapsed", () => {
    expect(classes(header({ expanded: false }), /<svg[^>]*class="([^"]*)"/)).toContain("-rotate-90");
    expect(header({ expanded: false })).not.toContain("rotate-180");
    expect(classes(header({ expanded: true }), /<svg[^>]*class="([^"]*)"/)).not.toContain("-rotate-90");
  });

  it("uses the full-strength muted label and a 50% rule", () => {
    const html = header({ expanded: true });
    expect(classes(html, /<button[^>]*class="([^"]*)"/)).toContain("text-sidebar-muted-foreground");
    expect(html).not.toContain("text-sidebar-muted-foreground/60");
    expect(rule(html)).toContain("bg-sidebar-border/50");
  });

  it("hides the rule when a trailing accessory is shown", () => {
    expect(rule(header({ expanded: true, accessory: <span>3</span> }))).toContain("invisible");
    expect(rule(header({ expanded: true }))).not.toContain("invisible");
  });
});

describe("CommandFooter", () => {
  it("has a hairline top border", () => {
    expect(classes(renderToStaticMarkup(<CommandFooter />), /class="([^"]*)"/)).toEqual(
      expect.arrayContaining(["border-t", "border-foreground/[0.07]"]),
    );
  });
});

describe("toastHelpers", () => {
  it("no longer exports hiddenToastActionProps", () => {
    expect(Object.keys(toastHelpers)).not.toContain("hiddenToastActionProps");
    expect(Object.keys(toastHelpers)).toContain("stackedThreadToast");
  });
});
