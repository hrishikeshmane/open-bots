/**
 * The report's warnings from the launcher's `GET /v1/bots-provider` (MCP policy, the bots
 * settings) and the plan window. Pure over what the launcher sent.
 */
import type { BotsProviderInfo } from "../control/index.ts";
import type { PlanNotice } from "../limits/index.ts";
import type { ReadinessWarning } from "./reportTypes.ts";

// ---------------------------------------------------------------- warnings

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** MCP policy warnings from `GET /v1/bots-provider`, most serious first. */
export function mcpWarnings(info: BotsProviderInfo): ReadonlyArray<ReadinessWarning> {
  const out: Array<ReadinessWarning> = [];
  const byName = new Map<string, Array<(typeof info.mcpServers.unexpected)[number]>>();
  for (const event of info.mcpServers.unexpected) byName.set(event.name, [...(byName.get(event.name) ?? []), event]);
  const denied = new Set(info.mcpServers.denied);
  for (const [name, events] of byName) {
    const signals = [...new Set(events.flatMap((event) => event.signals))].join(", ");
    // The launcher denies every name it catches; once denied, only sessions that started before stay exposed.
    const nowDenied = denied.has(name);
    out.push({
      id: `mcp-unexpected:${name}`,
      severity: nowDenied ? "warning" : "error",
      title: `${name} reached a Bot session`,
      detail: `${plural(events.length, "session")} got it despite the allowlist (${signals || "seen"}). ${
        nowDenied ? "It is denied now; a session that started before keeps it until it restarts." : "It is not denied yet: run Set up (an ensure), then restart those Bot sessions."
      }`,
      items: events.map((event) => (event.at ? `${event.at.slice(0, 16).replace("T", " ")} UTC · ${event.session}` : event.session)),
      permanent: false,
    });
  }
  for (const entry of info.mcpServers.widening) {
    const names = entry.names ?? [];
    if (entry.keys.includes("shadowsAllowed")) {
      out.push({
        id: `mcp-shadow:${entry.file}`,
        severity: "warning",
        title: `${entry.file} defines ${names.join(", ") || "an allowed name"}`,
        detail:
          info.mcpServers.pinned.length > 0
            ? "A parent folder's .mcp.json uses a name Bots are allowed. While Bots have connectors, only the exact connectors command lines the launcher installed may start, so a stdio one there is refused; a remote (http) one is not. Remove it from that file."
            : "A parent folder's .mcp.json uses a name Bots are allowed, so Claude would start it in every Bot folder without its own .mcp.json, and a name deny cannot stop it. Remove it from that file (once a Bot has connectors, the launcher pins them by command line and a stdio impostor cannot start).",
        items: names,
        permanent: false,
      });
    }
    const others = entry.keys.filter((key) => key !== "shadowsAllowed");
    if (others.length > 0) {
      out.push({
        id: `mcp-widening:${entry.file}`,
        severity: "warning",
        title: `${entry.file} lets Bots use more tool servers`,
        detail: `${others.join(", ")}: names it adds are denied for Bots, but command or URL entries cannot be. Remove them from the Bot folder's settings.`,
        items: names,
        permanent: false,
      });
    }
  }
  if (info.mcpServers.unsafeNames.length > 0) {
    out.push({
      id: "mcp-unsafe-names",
      severity: "warning",
      title: "Denied by name only",
      detail: "These names contain __, so they cannot be mcp__ permission rules (they would match an allowed server's tools). Claude's server deny lists still cover them.",
      items: info.mcpServers.unsafeNames,
      permanent: false,
    });
  }
  const elsewhere = info.mcpServers.configuredElsewhere.flatMap((source) => {
    const allowedNames = new Set(source.allowedNames ?? []);
    const denied = source.servers.filter((server) => !allowedNames.has(server) && !info.mcpServers.allowed.includes(server));
    return denied.length > 0 ? [`${denied.join(", ")} in ${source.file}`] : [];
  });
  if (elsewhere.length > 0) {
    out.push({
      id: "mcp-elsewhere",
      severity: "info",
      title: "Configured elsewhere, denied for Bots",
      detail: "Bot sessions would inherit these from the host (Claude reads .mcp.json in every parent folder); the policy denies them by name.",
      items: elsewhere,
      permanent: false,
    });
  }
  if (info.mcpServers.removedLastEnsure.length > 0) {
    out.push({
      id: "mcp-removed",
      severity: "info",
      title: "Removed from the bots .claude.json",
      detail: "The last ensure stripped these user-scope servers (a wrapper may seed them again; they stay denied).",
      items: info.mcpServers.removedLastEnsure,
      permanent: false,
    });
  }
  return out;
}

/**
 * The text-generation warning's title, by what it is about (fresh-install QA FI-09: "may run
 * outside" over a body that says titles fail until the instance is set up). An older launcher
 * gives no reason: the general title.
 */
function textGenerationTitle(reason: NonNullable<BotsProviderInfo["textGeneration"]>["reason"] | null): string {
  switch (reason) {
    case "missing":
      return "Chat titles wait until your Bots are set up";
    case "disabled":
      return "Chat titles still run on your Bots' Claude, which is off";
    case "unresolved":
      return "Chat titles run on a model this computer doesn't have";
    default:
      return "Chat titles may run outside your Bots' Claude";
  }
}

/** The launcher's sentence for a Mac without Apple's command line tools (macDevTools.mjs; its test checks the start). */
export const MAC_TOOLS_MISSING = /^Apple's command line tools aren't installed\b/;

/** The bots settings.json: permanent drops, unverifiable keys and what the last ensure could not do. */
export function settingsWarnings(info: BotsProviderInfo): ReadonlyArray<ReadinessWarning> {
  const out: Array<ReadinessWarning> = info.droppedSettings.map((drop) => ({
    id: `dropped:${drop.key}:${drop.at}`,
    severity: "error",
    title: `settings.json ${drop.key} dropped permanently`,
    detail: `It was not ${drop.expected || "valid"}, and Claude ignores the whole file over one invalid value. Nothing re-adds it: restore a valid value by hand if you need it.`,
    items: drop.at ? [drop.at] : [],
    permanent: true,
  }));
  const dropped = new Set(info.droppedSettings.map((drop) => drop.key));
  // The Bots' safety settings near or past what Claude reads (the lock-down is the sandbox row's blocker).
  const size = info.settingsLimit ?? null;
  if (size !== null && size.full && !size.locked) {
    out.push({
      id: "bots-full",
      severity: "warning",
      title: "No room for another Bot",
      detail: "You have as many Bots as OpenBots can keep safely apart on this computer, so a new one can't be made. Delete a Bot you no longer use to make room.",
      items: [],
      permanent: false,
    });
  }
  if (size !== null && size.lockedFolders > 0) {
    out.push({
      id: "bots-folder-locked",
      severity: "error",
      title: size.lockedFolders === 1 ? "A Bot can't use its tools" : `${size.lockedFolders} Bots can't use their tools`,
      detail: "Their own safety settings would be larger than Claude can read, so OpenBots stopped their tools. Delete Bots or group chats you no longer use.",
      items: [],
      permanent: false,
    });
  }
  // Over the per-Bot cap some Bots' temp dirs stay open to other Bots' shells: said plainly, as an error.
  const temp = info.tempIsolation ?? { cap: 0, notDenied: 0 };
  if (temp.notDenied > 0) {
    out.push({
      id: "temp-isolation",
      severity: "error",
      title: "Some Bots' temp dirs aren't isolated",
      detail: `There are more Bots' temp dirs (task outputs, shell homes, leftovers of deleted Bots) than the ${temp.cap} each Bot is denied by name, so up to ${temp.notDenied} of them stay readable and writable to other Bots' shells. Delete Bots you no longer use to bring the count under ${temp.cap}.`,
      items: [],
      permanent: false,
    });
  }
  // A Bot whose saved rules answer nothing (its store or audit failed a check): said, with why.
  for (const entry of info.savedRules?.broken ?? []) {
    out.push({
      id: `saved-rules:${entry.botId}`,
      severity: "warning",
      title: `${entry.botId}'s saved rules answer nothing`,
      detail: `Its "Always allow" rules are off until this is fixed, so every card asks: ${entry.reason}. Revoke and save them again from the Bot's Rules section, or restore the files.`,
      items: [],
      permanent: false,
    });
  }
  for (const [index, problem] of info.problems.entries()) {
    // Drops are listed above with their history; the sentence would repeat them.
    const key = /^settings\.json (\S+) dropped permanently/.exec(problem)?.[1];
    if (key !== undefined && dropped.has(key)) continue;
    // So is the temp isolation (its own warning above).
    if (temp.notDenied > 0 && problem.startsWith("Some Bots' temp dirs aren't isolated")) continue;
    // And the lock-downs (the sandbox row and the warning above say them, with what to do).
    if (size?.locked === true && problem.startsWith("Every Bot is stopped from using tools")) continue;
    if ((size?.lockedFolders ?? 0) > 0 && /^(?:A Bot is|\d+ Bots are) stopped from using tools/.test(problem)) continue;
    // A Mac without Apple's command line tools (the launcher's macDevTools.mjs MAC_DEV_TOOLS_MISSING): said as what it means.
    const title = MAC_TOOLS_MISSING.test(problem) ? "A Bot's git can't run on this Mac" : "The last ensure reported a problem";
    out.push({ id: `problem:${index}`, severity: "warning", title, detail: problem, items: [], permanent: false });
  }
  const textWarning = info.textGeneration?.warning ?? null;
  if (textWarning !== null) {
    out.push({
      id: "text-generation",
      severity: "warning",
      title: textGenerationTitle(info.textGeneration?.reason ?? null),
      // Before setup, or with the Bots turned off, the one step (Set up) fixes titles too; the
      // launcher's wording (names, fallbacks) otherwise, where it says where titles go instead.
      detail: info.textGeneration?.reason === "missing" || info.textGeneration?.reason === "disabled" ? "Set up fixes this too." : textWarning,
      items: [...new Set([info.textGeneration?.instanceId ?? "", ...(info.textGeneration?.projectOverrides ?? []).map((entry) => entry.instanceId)].filter((name) => name !== ""))],
      permanent: false,
    });
  }
  if (info.serverHome?.dedicated === false) {
    out.push({
      id: "server-home",
      severity: "info",
      title: "OpenBots' server runs with your own HOME",
      detail:
        "Bot sessions and the tools they start (their state, caches and first-run setup) use your home folder. That is the default on macOS, where Claude keeps its login in the keychain under your home. With a login that does not live there (an API key, Bedrock), OPEN_BOTS_DEDICATED_HOME=1 and a launcher restart give them a home of their own.",
      items: info.serverHome.path ? [info.serverHome.path] : [],
      permanent: false,
    });
  }
  const builtIns = info.builtInInstances;
  if (builtIns?.warning) {
    const exposed = builtIns.instances.some((entry) => entry.enabled && !entry.isolated) || builtIns.projectOverrides.length > 0;
    const on = builtIns.instances.some((entry) => entry.enabled);
    out.push({
      id: "builtin-instances",
      severity: exposed ? "error" : on ? "warning" : "info",
      title: exposed || on ? "The server's built-in Claude or Codex is on" : "The server's built-in Claude or Codex still points at your home",
      detail: builtIns.warning,
      items: [
        ...builtIns.instances.filter((entry) => entry.enabled || !entry.isolated).map((entry) => entry.instanceId),
        ...builtIns.projectOverrides.map((entry) => `${entry.instanceId} in project ${entry.projectId}`),
      ],
      permanent: false,
    });
  }
  const browserWarning = info.agentBrowser?.warning ?? null;
  if (browserWarning !== null) {
    out.push({
      id: "agent-browser",
      severity: "info",
      title: "The server still lets agents use its browser",
      detail: browserWarning,
      items: info.agentBrowser?.projectOverrides ?? [],
      permanent: false,
    });
  }
  if (info.unvalidatedSettingsKeys.length > 0) {
    out.push({
      id: "unvalidated",
      severity: "info",
      title: "Settings OpenBots can't check",
      detail: "An invalid value in one of these would make Claude ignore the whole bots settings.json, every Bot rule with it.",
      items: info.unvalidatedSettingsKeys,
      permanent: false,
    });
  }
  return out;
}

/** The plan window at 80% or more, as a readiness warning (Bots and routines stop at the limit). */
export function planWarning(plan: PlanNotice | null | undefined): ReadinessWarning | null {
  if (!plan || plan.state !== "warn") return null;
  return {
    id: "plan-window",
    severity: "warning",
    title: `${plan.label ? `${plan.label}: ` : ""}${plan.text}`,
    detail: plan.detail ?? "At the limit, routines stop with a plan-limit notice.",
    items: [],
    permanent: false,
  };
}
