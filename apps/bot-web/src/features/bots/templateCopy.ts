/**
 * The create form's line under a template ("Starts with 2 routines, paused · works best with Gmail
 * and Slack; nothing is connected now."). Pure, so the sentence is tested. A Bot being created on
 * Codex gets no app suggestion: Codex Bots can't use apps yet (CP-07, shot 07).
 */
import { appName, type BotTemplate } from "@open-bots/bot-kit/bots";

export function templateStartsLine(template: Pick<BotTemplate, "starterRoutines" | "requiredConnectors">, options: { readonly apps: boolean }): string {
  const routines = `Starts with ${template.starterRoutines.length} routine${template.starterRoutines.length === 1 ? "" : "s"}, paused`;
  const apps = options.apps && template.requiredConnectors.length > 0 ? ` · works best with ${template.requiredConnectors.map((connector) => appName(connector.app)).join(", ")}; nothing is connected now` : "";
  return `${routines}${apps}.`;
}
