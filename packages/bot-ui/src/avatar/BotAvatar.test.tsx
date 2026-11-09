import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { lookFor } from "@open-bots/bot-kit/bots";

import { BotAvatar } from "./BotAvatar";

describe("BotAvatar", () => {
  it("is still unless a state is given, and draws the chosen character", () => {
    const html = renderToStaticMarkup(<BotAvatar color="#8a6cf0" shape="kit" size={24} />);
    expect(html).toContain('data-avatar-state="still"');
    expect(html).toContain('data-avatar-shape="kit"');
    expect(html).toContain("--avatar-size:24px");
    expect(html).toContain('aria-hidden="true"');
  });

  it("names itself as an image when labelled", () => {
    const html = renderToStaticMarkup(<BotAvatar label="Ana" shape="kit" />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Ana"');
  });

  it("draws a first-set shape as its successor, and an unknown one as its id's", () => {
    expect(renderToStaticMarkup(<BotAvatar shape="squircle" />)).toContain('data-avatar-shape="bubble"');
    expect(renderToStaticMarkup(<BotAvatar seed="ana" shape="pumpkin" />)).toContain(`data-avatar-shape="${lookFor("ana").shape}"`);
    expect(renderToStaticMarkup(<BotAvatar seed="ana" />)).toContain(lookFor("ana").color);
  });

  it("is one still drawing under 20px, wearing the state's face; live from 20px", () => {
    const tiny = renderToStaticMarkup(<BotAvatar seed="ana" shape="kit" size={16} state="working" />);
    expect(tiny.startsWith("<svg")).toBe(true);
    expect(tiny.match(/<svg/g)).toHaveLength(1);
    expect(tiny).toContain('data-avatar-state="still"');
    expect(tiny).not.toBe(renderToStaticMarkup(<BotAvatar seed="ana" shape="kit" size={16} />));
    expect(renderToStaticMarkup(<BotAvatar seed="ana" shape="kit" size={20} state="working" />)).toContain('data-avatar-state="working"');
  });
});
