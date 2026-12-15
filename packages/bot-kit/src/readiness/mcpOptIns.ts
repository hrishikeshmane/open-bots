/**
 * A super user's MCP server opt-ins: the names always allowed, how a name reads, what a new list
 * changes (for the confirm dialog) and the typed list parsed. Pure.
 */
import { MCP_SERVER_NAME, type BotsProviderInfo } from "../control/index.ts";

// ---------------------------------------------------------------- MCP opt-ins

/** Always allowed for Bots; opting them in is a no-op. */
export const ALWAYS_ALLOWED_MCP_SERVERS: ReadonlyArray<string> = ["t3-code", "connectors"];

/** An MCP server as a person reads it: the two built in by what they are, an opt-in by its name. */
export function mcpServerLabel(name: string): string {
  return name === "t3-code" ? "OpenBots tools" : name === "connectors" ? "Apps" : name;
}

export interface OptInReview {
  /** Names the change opts in, each with why it deserves a second look. */
  readonly added: ReadonlyArray<{ readonly name: string; readonly flags: ReadonlyArray<string> }>;
  /** Names the change opts out (they are denied again). */
  readonly removed: ReadonlyArray<string>;
}

/**
 * What saving `next` as the opt-in list changes, for the confirm dialog: a name the policy denies
 * today (learned from the host, injected by a wrapper, or seen in a Bot session) or one a host file
 * configures (e.g. a server in ~/.mcp.json, which then reaches every Bot) is flagged.
 */
export function reviewOptIns(info: BotsProviderInfo, next: ReadonlyArray<string>): OptInReview {
  const current = new Set(info.options.userMcpServers);
  const leaked = new Set(info.mcpServers.unexpected.map((event) => event.name));
  const added = next
    .filter((name) => !current.has(name))
    .map((name) => {
      const flags: Array<string> = [];
      if (leaked.has(name)) flags.push("reached a Bot session before the policy caught it");
      if (info.mcpServers.denied.includes(name)) flags.push("denied today");
      for (const source of info.mcpServers.configuredElsewhere) {
        if (source.servers.includes(name)) flags.push(`configured in ${source.file}${source.scope === "ancestor" ? " (every Bot folder inherits it)" : ""}`);
      }
      return { name, flags };
    });
  return { added, removed: [...current].filter((name) => !next.includes(name)) };
}

/**
 * A super user's opt-in list as typed (commas, spaces or new lines) → the names to send to
 * `PUT /v1/bots-provider/options {userMcpServers}`, the ones the launcher would refuse, and the
 * always-allowed ones that need no opt-in.
 */
export function parseMcpServerNames(text: string): { readonly names: ReadonlyArray<string>; readonly invalid: ReadonlyArray<string>; readonly implicit: ReadonlyArray<string> } {
  const tokens = text.split(/[\s,]+/).map((token) => token.trim()).filter(Boolean);
  const names: Array<string> = [];
  const invalid: Array<string> = [];
  const implicit: Array<string> = [];
  for (const token of tokens) {
    if (ALWAYS_ALLOWED_MCP_SERVERS.includes(token)) {
      if (!implicit.includes(token)) implicit.push(token);
    } else if (!MCP_SERVER_NAME.test(token)) {
      if (!invalid.includes(token)) invalid.push(token);
    } else if (!names.includes(token)) {
      names.push(token);
    }
  }
  return { names, invalid, implicit };
}
