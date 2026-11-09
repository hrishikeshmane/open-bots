/**
 * A caller's size wins over a primitive's responsive default (GROK-PARITY: a `size-9` close button
 * drew 32px from 640px up because Button's `icon` size is `size-9 sm:size-8`).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { Badge } from "./badge";
import { Button } from "./button";
import { Toggle } from "./toggle";

const classOf = (html: string) => (/class="([^"]*)"/.exec(html)?.[1] ?? "").split(" ");

describe("caller sizes", () => {
  it("Button takes the caller's size at every width", () => {
    const cls = classOf(renderToStaticMarkup(<Button className="size-11" size="icon" />));
    expect(cls).toContain("size-11");
    expect(cls.filter((name) => /^(?:sm:)?size-/.test(name))).toEqual(["size-11"]);
  });

  it("Button keeps its responsive size when the caller sets none", () => {
    expect(classOf(renderToStaticMarkup(<Button size="icon" />))).toEqual(expect.arrayContaining(["size-9", "sm:size-8"]));
  });

  it("Toggle and Badge take the caller's height at every width", () => {
    expect(classOf(renderToStaticMarkup(<Toggle className="h-[26px]" />)).filter((name) => /^(?:sm:)?h-/.test(name))).toEqual(["h-[26px]"]);
    expect(classOf(renderToStaticMarkup(<Badge className="h-6" />)).filter((name) => /^(?:sm:)?h-/.test(name))).toEqual(["h-6"]);
  });
});
