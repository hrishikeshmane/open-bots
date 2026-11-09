// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { BotMarkdown } from "../markdown/BotMarkdown";
import { BotReactionPill, PeerCaption, UserBubble } from "./FeedRows";
import { PeerBubble } from "./HandoffCard";

const theme = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../styles/theme.css"), "utf8");

describe("the Bot's reaction pill (DESIGN §6)", () => {
  it("sits inside your bubble, names the Bot, and is no button", () => {
    const html = renderToStaticMarkup(<UserBubble badge={<BotReactionPill emoji="👀" name="Sales Outbound" />} text="Look at the list." />);
    expect(html).toMatch(/<span aria-label="Sales Outbound reacted 👀"[^>]*role="img"[^>]*>👀<\/span><\/div>/u);
    expect(html).not.toContain("<button");
    // Nothing reserved under the bubble: it lands without moving anything (it hangs into the next row's margin).
    expect(html).toMatch(/class="flex w-full items-start justify-end gap-2"/u);
    expect(html).not.toMatch(/\bmb-3\b/u);
    expect(html).toMatch(/class="absolute -bottom-4 [^"]*end-2\.5[^"]*" data-corner="right"/u);
    // Beside your own reaction (on the end corner) it takes the start one.
    expect(renderToStaticMarkup(<BotReactionPill corner="left" emoji="👍" name="Sales Outbound" />)).toMatch(/start-2\.5[^"]*" data-corner="left"/u);
  });

  it("pops on Grok's spring: a small overshoot that never passes 1.08, and only a fade under reduced motion", () => {
    expect(renderToStaticMarkup(<BotReactionPill animate emoji="👍" name="Sales Outbound" />)).toMatch(/class="[^"]*\bchip-pop\b[^"]*" data-corner/u);
    const rule = /@utility chip-pop \{([\s\S]*?)\n\}/u.exec(theme)?.[1] ?? "";
    expect(rule).toMatch(/@starting-style \{\s*opacity: 0;\s*scale: var\(--motion-pop-chip\);/u);
    expect(rule).toContain("transition-timing-function: var(--ease-out), var(--ease-pop);");
    expect(rule).toMatch(/prefers-reduced-motion: reduce\) \{\s*transition-property: opacity;/u);
    const from = Number(/--motion-pop-chip: ([\d.]+);/u.exec(theme)?.[1]);
    const stops = (/--ease-pop: linear\(([^)]*)\);/u.exec(theme)?.[1] ?? "").split(",").map(Number);
    const peak = from + (1 - from) * Math.max(...stops);
    expect(stops.at(-1)).toBe(1);
    expect(peak).toBeGreaterThan(1.02);
    expect(peak).toBeLessThanOrEqual(1.08);
  });
});

describe("\"Messages from …\" (DESIGN §7)", () => {
  const bot = (name: string, color: string | null = "#2f9e44") => ({ name, color, shape: "squircle" });
  const caption = (names: ReadonlyArray<string>) => renderToStaticMarkup(<PeerCaption senders={names.map((name) => bot(name))} />);
  const words = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/gu, "").replace(/<[^>]+>/gu, "");

  it("words one, two, three and four or more senders, each named with a 14px face in the strong text", () => {
    expect(words(caption(["Account Manager"]))).toBe("Messages from Account Manager");
    expect(words(caption(["Account Manager", "Chief"]))).toBe("Messages from Account Manager and Chief");
    expect(words(caption(["Account Manager", "Chief", "Ops"]))).toBe("Messages from Account Manager, Chief and Ops");
    const four = caption(["Account Manager", "Chief", "Ops", "Legal"]);
    expect(words(four)).toBe("Messages from Account Manager, Chief and 2 others");
    expect(four.match(/data-sender=""/gu)).toHaveLength(2);
    expect(four.match(/data-avatar-shape="[a-z]+"[^>]*--avatar-size:14px/gu)).toHaveLength(2);
    expect(four).toMatch(/class="inline-flex items-center gap-1 align-bottom font-medium text-strong" data-sender=""/u);
  });

  it("is a separator in the day caption's style, labelled with every sender, and draws no hairline", () => {
    const html = caption(["Account Manager", "Chief"]);
    expect(html).toMatch(/^<div aria-label="Messages from Account Manager and Chief" class="self-center text-center text-xs text-faint[^"]*" data-testid="peer-caption" role="separator">/u);
    expect(html).not.toMatch(/border|h-px|<hr/u);
  });

  it("the peer bubble's sender name takes that Bot's colour; without one it stays the strong text", () => {
    const peer = (color: string | null) => renderToStaticMarkup(<PeerBubble at={null} consent="Allowed by you · 3:14 PM" context={null} files={[]} from={bot("Chief", color)} label="handed this over" role="handoff" task="Flag the priority accounts." />);
    expect(peer("#2f9e44")).toMatch(/class="[^"]*text-bot" data-testid="peer-name" style="--bot:#2f9e44"/u);
    expect(peer(null)).toMatch(/class="[^"]*text-strong" data-testid="peer-name"/u);
    // Kept (arena E): the label, the consent line and the task itself.
    expect(peer(null)).toContain("handed this over");
    expect(peer(null)).toContain("Allowed by you · 3:14 PM");
    expect(peer(null)).toContain("Flag the priority accounts.");
  });

  it("the reply below colours mentions of the caption's names only, with a face, never inside code", () => {
    const html = renderToStaticMarkup(
      <BotMarkdown mentions={[bot("Account Manager", "#2f9e44"), bot("Chief", null)]} text={"Account Manager sent the threads; Chief flagged two. Ops said nothing.\n\n`Chief` stays code.\n\n```\nAccount Manager\n```"} />,
    );
    expect(html.match(/data-mention=""/gu)).toHaveLength(2);
    expect(html).toMatch(/<span class="font-medium whitespace-nowrap text-bot" data-mention="" data-mention-name="Account Manager" style="--bot:#2f9e44"><span data-mention-face=""><(?:span|svg)[^>]*data-avatar-shape="[a-z]+"[^>]*--avatar-size:14px[\s\S]*?<\/span>Account Manager<\/span>/u);
    expect(html).toMatch(/<span class="font-medium whitespace-nowrap text-strong" data-mention="" data-mention-name="Chief"><span data-mention-face=""><(?:span|svg)[^>]*data-avatar-shape="[a-z]+"[\s\S]*?<\/span>Chief<\/span>/u);
    expect(html).toMatch(/<code[^>]*>Chief<\/code>/u);
    expect(html).not.toContain('data-mention-name="Ops"');
    // Without names nothing is marked.
    expect(renderToStaticMarkup(<BotMarkdown text="Chief flagged two." />)).not.toContain("data-mention");
  });
});
