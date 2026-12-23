import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { RoutineProposalCard, type RoutineProposalView } from "./ProposalCard";

const PROMPT = "Look ahead at my day. Using our recent chat, MEMORY.md, USER.md and the apps you can read… If nothing is worth my attention, reply with just NO_REPLY.";
const base: RoutineProposalView = {
  title: "Look ahead",
  prompt: PROMPT,
  when: "Weekdays at 8:30 AM",
  zone: null,
  nextRuns: ["Mon, Nov 16, 8:30 AM"],
  perDay: "1 run a day · this Bot's cap is 48 a day",
  where: "In OpenBot's chat, at its permission level",
};
const ready = { kind: "ready", warning: null } as const;
/** The markup with every collapsed `<details>` body removed: what shows before a tap. */
const shown = (html: string) => html.replace(/<details(?![^>]*\bopen)[^>]*>(<summary[\s\S]*?<\/summary>)[\s\S]*?<\/details>/g, "$1");

describe("a routine proposal card", () => {
  it("shows a Bot's own proposal with its exact prompt and its runs against the cap", () => {
    const html = renderToStaticMarkup(<RoutineProposalCard state={ready} view={base} />);
    expect(html).toContain("It sends this each time:");
    expect(shown(html)).toContain("NO_REPLY");
    expect(html).toContain('data-testid="proposal-per-day"');
  });

  it("shows an offer of OpenBots' own as one plain line, its prompt folded behind a disclosure and no runs line", () => {
    const summary = "Looks over your day and suggests up to three things it could take off your plate.";
    const html = renderToStaticMarkup(<RoutineProposalCard state={ready} view={{ ...base, summary, perDay: null }} />);
    const visible = shown(html);
    expect(visible).toContain(summary);
    expect(visible).toContain("What it sends each time");
    for (const word of ["MEMORY.md", "USER.md", "NO_REPLY", "It sends this", "of your 48"]) expect(visible).not.toContain(word);
    expect(html).not.toContain('data-testid="proposal-per-day"');
    // Still the exact prompt, one tap away.
    expect(html).toMatch(/<details[^>]*data-testid="proposal-details"[\s\S]*data-testid="proposal-prompt"[\s\S]*NO_REPLY/);
  });

  it("a created card has no word of an earlier failure left (another tab was making it, and made it)", () => {
    const error = "Another tab is creating it.";
    expect(renderToStaticMarkup(<RoutineProposalCard error={error} state={ready} view={base} />)).toContain(error);
    expect(renderToStaticMarkup(<RoutineProposalCard error={error} onOpen={() => {}} state={{ kind: "created", note: null }} view={base} />)).not.toContain(error);
  });

  it("a created card offers Open routine, and none once its once reminder ran (the server removed it)", () => {
    const created = { kind: "created", note: null } as const;
    expect(renderToStaticMarkup(<RoutineProposalCard onOpen={() => {}} state={created} view={base} />)).toContain('data-testid="proposal-open"');
    const ran = renderToStaticMarkup(<RoutineProposalCard state={created} view={{ ...base, when: "Ran once, on Fri, Dec 11 at 9:42 PM", once: true }} />);
    expect(ran).toContain("Ran once");
    expect(ran).not.toContain("proposal-open");
    expect(ran).not.toContain("proposal-create");
  });
});
