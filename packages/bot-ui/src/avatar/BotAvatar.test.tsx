import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { lookFor } from "@open-bots/bot-kit/bots";
import { AVATAR_COUNTERPARTS, AVATAR_FAMILIES, AVATAR_FAMILY, AVATAR_SHAPES } from "@open-bots/bot-kit/domain";

import { BotAvatar } from "./BotAvatar";
import { artFit, detailOf, viewBoxAt } from "./still";

const own = AVATAR_SHAPES[2]!;
const other = AVATAR_FAMILIES[AVATAR_FAMILY === "pixel" ? "flat" : "pixel"][0]!;

describe("BotAvatar", () => {
  it("is still unless a state is given, and draws the chosen character", () => {
    const html = renderToStaticMarkup(<BotAvatar color="#8a6cf0" shape={own} size={24} />);
    expect(html).toContain('data-avatar-state="still"');
    expect(html).toContain(`data-avatar-shape="${own}"`);
    expect(html).toContain(`data-avatar-family="${AVATAR_FAMILY}"`);
    expect(html).toContain("--avatar-size:24px");
    expect(html).toContain('aria-hidden="true"');
  });

  it("names itself as an image when labelled", () => {
    const html = renderToStaticMarkup(<BotAvatar label="Ana" shape={own} />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Ana"');
  });

  it("draws a character of the other family as its counterpart, and an unknown one as its id's", () => {
    expect(renderToStaticMarkup(<BotAvatar shape={other} />)).toContain(`data-avatar-shape="${AVATAR_COUNTERPARTS[other]}"`);
    expect(renderToStaticMarkup(<BotAvatar seed="ana" shape="pumpkin" />)).toContain(`data-avatar-shape="${lookFor("ana").shape}"`);
    expect(renderToStaticMarkup(<BotAvatar seed="ana" />)).toContain(lookFor("ana").color);
  });

  it("is one still drawing under 20px, in the state's pose, with no player; live from 20px", () => {
    const tiny = renderToStaticMarkup(<BotAvatar seed="ana" shape={own} size={16} state="asleep" />);
    expect(tiny.startsWith("<svg")).toBe(true);
    expect(tiny.match(/<svg/g)).toHaveLength(1);
    expect(tiny).toContain('data-avatar-state="still"');
    expect(tiny).not.toContain("data-avatar-stage");
    expect(tiny).not.toBe(renderToStaticMarkup(<BotAvatar seed="ana" shape={own} size={16} />));
    const live = renderToStaticMarkup(<BotAvatar seed="ana" shape={own} size={20} state="working" />);
    expect(live).toContain('data-avatar-state="working"');
    expect(live).toContain("data-avatar-stage");
  });

  it("draws the still frame first: the server and the first paint never wait for the player", () => {
    const html = renderToStaticMarkup(<BotAvatar seed="ana" shape={own} size={72} state="done" />);
    expect(html.match(/<svg/g)).toHaveLength(1);
    expect(html).toContain('fill="currentColor"');
  });

  it("idles unasked from 48px (panel, onboarding), and stays still below unless asked", () => {
    expect(renderToStaticMarkup(<BotAvatar seed="ana" shape={own} size={72} />)).toContain('data-avatar-state="idle"');
    const row = renderToStaticMarkup(<BotAvatar seed="ana" shape={own} size={47} />);
    expect(row).toContain('data-avatar-state="still"');
    expect(row).not.toContain("data-avatar-stage");
    expect(renderToStaticMarkup(<BotAvatar seed="ana" shape={own} size={72} state="working" />)).toContain('data-avatar-state="working"');
    expect(renderToStaticMarkup(<BotAvatar seed="ana" shape={own} size={72} state={null} />)).toContain('data-avatar-state="still"');
  });

  it("wears the Bot's colour, and the refreshed palette for a first-palette color stored on disk", () => {
    expect(renderToStaticMarkup(<BotAvatar color="#f2763f" shape={own} />)).toContain("color:#eb7038");
    expect(renderToStaticMarkup(<BotAvatar color="#123456" shape={own} />)).toContain("color:#123456");
    expect(renderToStaticMarkup(<BotAvatar shape={own} />)).toContain("color:var(--bot)");
  });

  it("draws pixel art at a whole number of device pixels per cell where that costs little, and fills the box otherwise", () => {
    for (const size of [24, 48, 72, 96, 192]) expect(artFit("pixel", size)).toEqual({ scale: 1, crisp: true });
    for (const [size, drawn] of [[26, 24], [28, 24], [52, 48], [54, 48], [80, 72], [100, 96]] as const) expect(artFit("pixel", size).scale * size).toBeCloseTo(drawn, 9);
    for (const size of [16, 18, 20, 22, 32, 36, 40, 44, 46, 64]) expect(artFit("pixel", size)).toEqual({ scale: 1, crisp: true });
    // A 2x screen has twice the pixels to land on.
    expect(artFit("pixel", 18, 2)).toEqual({ scale: 1, crisp: true });
    expect(artFit("pixel", 14, 2).scale * 28).toBeCloseTo(24, 9);
    expect(artFit("flat", 28)).toEqual({ scale: 1, crisp: false });
  });

  it("keeps the grain and the glints only where a cell is big enough to show them", () => {
    expect(detailOf(20)).toEqual({ grain: false, glint: false });
    expect(detailOf(24)).toEqual({ grain: false, glint: false });
    expect(detailOf(36)).toEqual({ grain: false, glint: false });
    expect(detailOf(20, 2)).toEqual({ grain: false, glint: false });
    expect(detailOf(24, 2)).toEqual({ grain: true, glint: false });
    expect(detailOf(48)).toEqual({ grain: true, glint: true });
    if (AVATAR_FAMILY !== "pixel") return;
    const at = (size: number) => renderToStaticMarkup(<BotAvatar shape="kit" size={size} state="idle" />);
    expect(at(20)).not.toContain('<rect fill="#fff"');
    expect(at(20).match(/fill-opacity="0.07"/g)).toBeNull();
    expect(at(36).match(/fill-opacity="0.07"/g)).toBeNull();
    expect(at(48).match(/fill-opacity="0.07"/g)).toHaveLength(2);
    expect(at(36).match(/<rect fill="#fff"/g)).toBeNull();
    expect(at(48).match(/<rect fill="#fff"/g)).toHaveLength(2);
  });

  it("lands the art on whole pixels exactly, and never smooths pixel art", () => {
    // No float error in the viewBox (28 px: a 2-unit margin, not 2.0000000000000004).
    expect(viewBoxAt(24, artFit("pixel", 28).scale)).toBe("-2 -2 28 28");
    expect(viewBoxAt(24, artFit("pixel", 26).scale)).toBe("-1 -1 26 26");
    expect(viewBoxAt(24, 1)).toBe("0 0 24 24");
    for (const size of [16, 36, 72]) expect(renderToStaticMarkup(<BotAvatar shape={own} size={size} />).includes("crispEdges")).toBe(AVATAR_FAMILY === "pixel");
  });
});
