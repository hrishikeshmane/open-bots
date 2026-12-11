import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { lookFor } from "@open-bots/bot-kit/bots";
import { AVATAR_COUNTERPARTS, AVATAR_FAMILIES, AVATAR_FAMILY, AVATAR_SHAPES } from "@open-bots/bot-kit/domain";

import { artScale, BotAvatar } from "./BotAvatar";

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

  it("draws pixel art at a whole number of screen pixels per cell where that costs little, and fills the box otherwise", () => {
    for (const size of [24, 36, 48, 72, 96, 192]) expect(artScale("pixel", size)).toBe(1);
    expect(artScale("pixel", 28) * 28).toBe(24);
    expect(artScale("pixel", 40) * 40).toBe(36);
    expect(artScale("pixel", 52) * 52).toBe(48);
    expect(artScale("pixel", 16)).toBe(1);
    expect(artScale("pixel", 20)).toBe(1);
    expect(artScale("flat", 28)).toBe(1);
  });
});
