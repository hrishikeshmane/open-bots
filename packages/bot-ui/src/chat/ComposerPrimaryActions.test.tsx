import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { ComposerSendButton } from "./ComposerPrimaryActions";

const classOf = (html: string) => /class="([^"]*)"/.exec(html)?.[1]?.split(" ") ?? [];

describe("the send button (T3 #25869)", () => {
  it("turns grey while disabled instead of fading the accent", () => {
    const classes = classOf(renderToStaticMarkup(<ComposerSendButton aria-label="Send" disabled />));
    expect(classes).toEqual(expect.arrayContaining(["disabled:bg-foreground/12", "disabled:text-muted-foreground", "bg-message-action"]));
    expect(classes).not.toContain("disabled:opacity-64");
  });

  it("lets a caller's grown hit area out of its circle under a finger (it clips its own box otherwise)", () => {
    const classes = classOf(renderToStaticMarkup(<ComposerSendButton className="pointer-coarse:after:absolute pointer-coarse:after:min-h-11" />));
    expect(classes).toEqual(expect.arrayContaining(["overflow-hidden", "pointer-coarse:overflow-visible", "pointer-coarse:after:min-h-11"]));
  });

  it("keeps a caller's class next to the grey state", () => {
    const classes = classOf(renderToStaticMarkup(<ComposerSendButton className="size-11" />));
    expect(classes).toEqual(expect.arrayContaining(["size-11", "disabled:bg-foreground/12"]));
  });
});
