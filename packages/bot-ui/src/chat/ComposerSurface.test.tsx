/**
 * bot-ui's ComposerSurface and ComposerControl copies at T3 9e09926d97 (bumped from 88d104a35f; the
 * vendored history is squashed, so no PR numbers): the composer card is rounded-2xl, the context
 * strip became a plain row under it (`contextRow` / `data-context-row`, the card painting its own
 * glass) instead of a seamed drawer, and the controls lost their chevron and separator.
 */
import { Select } from "@base-ui/react/select";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import * as composerControl from "./ComposerControl";
import { ComposerControl, ComposerSelectControl } from "./ComposerControl";
import { ComposerSurface, composerMainSurfaceClassName } from "./ComposerSurface";

const classOf = (html: string, slot: string) => {
  const match = new RegExp(`<[^>]*${slot}[^>]*>`).exec(html)?.[0] ?? "";
  return /class="([^"]*)"/.exec(match)?.[1] ?? "";
};

describe("ComposerSurface", () => {
  it("marks a shell with a context row and hides the shell's glass for it", () => {
    const html = renderToStaticMarkup(<ComposerSurface.Shell contextRow />);
    expect(html).toContain('data-context-row="true"');
    expect(html).not.toContain("data-with-context");
    const shell = classOf(html, 'data-slot="composer-shell"');
    expect(shell).toContain("data-context-row:before:hidden");
    expect(shell).toContain("before:rounded-2xl");
    expect(shell).not.toContain("rounded-3xl");
    expect(shell).not.toContain("clip-path:shape");
    expect(shell).not.toContain("model-strip-transition");
  });

  it("leaves the attribute off without a context row", () => {
    expect(renderToStaticMarkup(<ComposerSurface.Shell />)).not.toMatch(/ data-context-row="/);
  });

  it("has the host paint its own glass under a context row, with no seam cut", () => {
    const host = classOf(renderToStaticMarkup(<ComposerSurface.Host />), 'data-slot="composer-host"');
    expect(host).toContain("rounded-2xl");
    expect(host).toContain(
      "group-data-context-row/composer-surface:before:bg-(--chat-composer-glass-surface)/(--glass-opacity)",
    );
    expect(host).not.toContain("polygon(");
    expect(host).not.toContain("rounded-3xl");
  });

  it("rounds the main surface at 2xl and drops the model-strip transition", () => {
    // T3 dropped ComposerSurface.Main for the class alone (the composer puts it on its own element).
    const main = composerMainSurfaceClassName();
    expect(main).toContain("rounded-2xl");
    expect(main).not.toContain("model-strip-transition");
    expect(main).not.toContain("polygon(");
  });

  it("draws the context strip as a row of page-coloured glass", () => {
    const strip = classOf(renderToStaticMarkup(<ComposerSurface.ContextStrip />), 'data-slot="composer-context-strip"');
    expect(strip).toBe("group/composer-context surface-glass relative flex w-full items-center gap-2 overflow-x-clip px-2 pt-2 text-muted-foreground");
  });
});

describe("ComposerControl", () => {
  it("uses the new sm and xs text colours and padding", () => {
    const sm = classOf(renderToStaticMarkup(<ComposerControl>Model</ComposerControl>), "");
    expect(sm.split(" ")).toEqual(expect.arrayContaining(["px-2", "text-foreground/80"]));
    expect(sm).not.toContain("px-2.5");
    expect(sm).not.toContain("text-secondary-label");

    const xs = classOf(renderToStaticMarkup(<ComposerControl size="xs">Model</ComposerControl>), "");
    expect(xs.split(" ")).toEqual(expect.arrayContaining(["text-foreground/70", "dark:text-muted-foreground", "hover:text-foreground"]));
    expect(xs).not.toContain("text-muted-foreground/70");
  });

  it("renders a select control without a chevron", () => {
    const html = renderToStaticMarkup(
      <Select.Root>
        <ComposerSelectControl>Effort</ComposerSelectControl>
      </Select.Root>,
    );
    expect(html).toContain("Effort");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("data-composer-control-chevron");
  });

  it("no longer exports the chevron and separator", () => {
    expect(Object.keys(composerControl)).not.toContain("ComposerControlChevron");
    expect(Object.keys(composerControl)).not.toContain("ComposerControlSeparator");
  });
});
