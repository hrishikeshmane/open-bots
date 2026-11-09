import { describe, expect, it } from "vite-plus/test";

import { integrityOf } from "../domain/index.ts";
import { OPEN_BOTS_RULES } from "./persona.ts";
import { draftFromTemplate, planNewBot } from "./plan.ts";
import { planAgentsRefresh } from "./refresh.ts";
import { findTemplate } from "./templates.ts";

const now = "2026-10-16T09:00:00.000Z";
const plan = (driver = "claudeAgent") =>
  planNewBot({
    draft: draftFromTemplate(findTemplate("chief-of-staff")!, { model: { instanceId: "claude-bots", model: "claude-haiku-4-5" }, avatar: { shape: "pill", color: "#4b9cf5" } }),
    template: findTemplate("chief-of-staff")!,
    context: { root: "/r", taken: [], now, createdWith: "t", driver },
  });

/** An AGENTS.md an older OpenBots wrote: the same Bot, without the newest rule. */
const olderAgents = (agents: string) => agents.replace(/^- If you have the delegate_task tool.*\n/m, "");

describe("planAgentsRefresh (the launcher's ensure)", () => {
  it("rewrites an AGENTS.md OpenBots wrote that the current rules render differently", () => {
    const { files, generated } = plan();
    const old = olderAgents(files["AGENTS.md"]!);
    expect(old).not.toBe(files["AGENTS.md"]);
    const result = planAgentsRefresh({ botJson: files["bot.json"]!, agents: old, generated: { ...generated, "AGENTS.md": integrityOf(old) }, driver: "claudeAgent" });
    expect(result).toEqual({ kind: "refresh", contents: files["AGENTS.md"], digest: generated["AGENTS.md"] });
    expect(result.kind === "refresh" && result.contents).toContain(OPEN_BOTS_RULES);
  });

  it("is current once rewritten (idempotent), and renders Codex's form for a Codex Bot", () => {
    const { files, generated } = plan();
    expect(planAgentsRefresh({ botJson: files["bot.json"]!, agents: files["AGENTS.md"]!, generated, driver: "claudeAgent" })).toEqual({ kind: "current" });
    // The same folder on codex-bots: Codex reads only AGENTS.md, so the soul goes inline.
    const codex = planAgentsRefresh({ botJson: files["bot.json"]!, agents: files["AGENTS.md"]!, generated, driver: "codex" });
    expect(codex.kind).toBe("refresh");
    expect(codex.kind === "refresh" && codex.contents).toContain("## Soul");
    const codexFiles = plan("codex").files;
    expect(planAgentsRefresh({ botJson: codexFiles["bot.json"]!, agents: codexFiles["AGENTS.md"]!, generated: plan("codex").generated, driver: "codex" })).toEqual({ kind: "current" });
  });

  it("never touches a hand edit, a bot.json it didn't write, or what it has no digest for", () => {
    const { files, generated } = plan();
    const old = olderAgents(files["AGENTS.md"]!);
    const recorded = { ...generated, "AGENTS.md": integrityOf(old) };
    const edited = `${old}\n- My own extra rule.\n`;
    expect(planAgentsRefresh({ botJson: files["bot.json"]!, agents: edited, generated: recorded, driver: "claudeAgent" })).toEqual({ kind: "kept", reason: "agents-edited" });
    const otherSpec = files["bot.json"]!.replace('"Chief of Staff"', '"Chief of Staff (mine)"');
    expect(planAgentsRefresh({ botJson: otherSpec, agents: old, generated: recorded, driver: "claudeAgent" })).toEqual({ kind: "kept", reason: "spec-changed" });
    const { "AGENTS.md": _agents, ...noAgentsDigest } = recorded;
    expect(planAgentsRefresh({ botJson: files["bot.json"]!, agents: old, generated: noAgentsDigest, driver: "claudeAgent" })).toEqual({ kind: "kept", reason: "not-recorded" });
    expect(planAgentsRefresh({ botJson: files["bot.json"]!, agents: null, generated: recorded, driver: "claudeAgent" })).toEqual({ kind: "kept", reason: "missing" });
    const broken = "{ not json";
    expect(planAgentsRefresh({ botJson: broken, agents: old, generated: { ...recorded, "bot.json": integrityOf(broken) }, driver: "claudeAgent" })).toEqual({ kind: "kept", reason: "invalid-spec" });
  });
});
