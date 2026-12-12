// @vitest-environment jsdom
/** A proposal card's runs line: the cap shows while a routine can still run, never once a once reminder ran. */
import { RoutineProposalCard } from "@open-bots/bot-ui/chat/ProposalCard";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

const { viewOf } = await import("./ProposalRow");

const ONCE = { kind: "once", at: "2026-12-11T15:00:00Z" } as const;
const NOW = Date.parse("2026-12-12T09:00:00Z");
const card = (state: "done" | null) =>
  renderToStaticMarkup(<RoutineProposalCard state={{ kind: "created", note: null }} view={viewOf("Call Ana", "Remind me to call Ana.", ONCE, "UTC", "Ops", 48, NOW, null, state)} />);

describe("a once reminder's proposal card", () => {
  it("before it runs: Runs once, against this Bot's cap", () => {
    expect(card(null)).toContain("Runs once · this Bot&#x27;s cap is 48 a day");
  });

  it("after it ran: Ran once, and no runs line or cap", () => {
    const html = card("done");
    expect(html).toContain("Ran once");
    expect(html).not.toContain('data-testid="proposal-per-day"');
    expect(html).not.toMatch(/cap is|Runs once/);
  });
});
