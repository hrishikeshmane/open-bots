/**
 * What a resolved request's outcome line names in the chat feed: the app's action, "Run …",
 * "Edit MEMORY.md", "Edited notes.md", the body an owner's edit sent, whether a call went
 * through. Pure; feed.ts's deriver reads them.
 */
import { approvalDetail, type ApprovalToolLink } from "@open-bots/t3-adapter/policy";
import type { ChatItem } from "@open-bots/t3-adapter/types";
import { visibleText } from "../bots/hidden.ts";
import { shownApprovalTarget } from "./approvals.ts";
import { connectorActionLabel, connectorTool } from "./connectors.ts";
import { computerConfirmSummary, isComputerConfirmApproval } from "./computer.ts";
import { baseName } from "./format.ts";

export const capitalize = (text: string) => (text ? text[0]!.toUpperCase() + text.slice(1) : text);

/** The confirm's summary from its linked call's input (`preview_confirm {token, summary}`), or null. */
export function computerConfirmOfLink(link: ApprovalToolLink | null): string | null {
  const tool = link?.tool ?? null;
  return tool?.kind === "tool" && tool.input.kind === "object" ? computerConfirmSummary(tool.input.value) : null;
}

/** What a resolved approval was about, for its outcome line: the app's action, "Run …", "Edit MEMORY.md". */
export function approvalOutcomeDetail(connector: ReturnType<typeof connectorTool>, link: ApprovalToolLink | null, prompt: string | null, approval?: { readonly requestKind: string; readonly appName: string | null; readonly nativeId: string | null }): string | null {
  if (connector) return capitalize(connectorActionLabel(connector, "present"));
  const tool = link?.tool ?? null;
  // The computer's confirm: "Allowed once · Open shop.example?", never its prompt or token.
  if (isComputerConfirmApproval({ requestKind: approval?.requestKind ?? "", prompt, appName: approval?.appName ?? null, nativeId: approval?.nativeId ?? null }, tool?.kind === "tool" ? { toolName: tool.toolName, sourceKey: tool.toolSource?.key ?? null } : null)) {
    return computerConfirmOfLink(link);
  }
  if (tool?.kind === "file_change") {
    const first = tool.paths[0] ?? tool.fileName;
    return `Edit ${visibleText(baseName(first))}${tool.paths.length > 1 ? ` +${tool.paths.length - 1}` : ""}`;
  }
  const found = approvalDetail({ prompt }, link);
  // Credentials masked, as the card showed it (research 29 #11).
  const shown = found ? { ...found, text: shownApprovalTarget(found.text, { prose: tool?.kind === "tool" }).text } : null;
  return shown ? (shown.isCommand ? `Run ${shown.text}` : shown.text) : null;
}

/** "Edited notes.md" (+N more) for an edit a session grant allowed: its files as the grant checked them, else the call's. */
export function editedDetail(files: ReadonlyArray<string>, link: ApprovalToolLink | null): string {
  const tool = link?.tool ?? null;
  const names = files.length > 0 ? files : tool?.kind === "file_change" ? (tool.paths.length > 0 ? tool.paths : [tool.fileName]) : [];
  if (names.length === 0) return "Edited a file";
  return `Edited ${visibleText(baseName(names[0]!))}${names.length > 1 ? ` +${names.length - 1}` : ""}`;
}

/** Whether a tool call went through: completed without a failed output (true), ended otherwise (false), or still runs (null). */
/** The body an owner's edit sent (any edited field but a subject), or null. */
export function editedBody(edit: Readonly<Record<string, string>> | undefined): string | null {
  if (edit === undefined) return null;
  const key = Object.keys(edit).find((name) => name !== "subject" && name !== "title");
  return key === undefined ? null : edit[key]!;
}

export function callSucceeded(tool: Extract<ChatItem, { readonly kind: "tool" }>): boolean | null {
  if (tool.outputFailed || ["failed", "cancelled", "interrupted"].includes(tool.status)) return false;
  return tool.status === "completed" ? true : null;
}
