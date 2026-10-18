/**
 * Reading a thread for the smoke test and fixtures: the adapter's plain
 * ThreadView (`@open-bots/t3-adapter/script` live, `/fixtures` replayed),
 * typed structurally so unit tests can pass plain objects.
 */
import type { ThreadView } from "@open-bots/t3-adapter/fixtures";

export type ViewLike = Pick<ThreadView, "runStatus" | "requests" | "items">;
export type ItemLike = ViewLike["items"][number];

export const TERMINAL_RUN_STATUSES = ["completed", "failed", "cancelled", "interrupted", "rolled_back"];

export function assistantText(view: ViewLike): string {
  return view.items
    .filter((item) => item.type === "assistant_message")
    .map((item) => item.text ?? "")
    .join("\n");
}

/** The tool each approval links to by §1.4's primary rule (same provider turn and native id). */
export function approvalLinks(view: ViewLike): ReadonlyArray<{ readonly toolName: string | null }> {
  return view.items
    .filter((item) => item.type === "approval_request")
    .map((approval) => {
      const tool = view.items.find(
        (candidate) =>
          candidate.type === "dynamic_tool" &&
          candidate.providerTurnId === approval.providerTurnId &&
          candidate.nativeId !== null &&
          candidate.nativeId === approval.nativeId,
      );
      return { toolName: tool?.toolName ?? null };
    });
}

export interface ViewSummary {
  readonly runStatus: string | null;
  /** Turn-item types in feed order, first occurrence only. */
  readonly itemTypes: ReadonlyArray<string>;
  readonly tools: ReadonlyArray<string>;
  readonly linkedApprovals: ReadonlyArray<string>;
  readonly text: string;
}

export function summarize(view: ViewLike): ViewSummary {
  return {
    runStatus: view.runStatus,
    itemTypes: [...new Set(view.items.map((item) => item.type))],
    tools: [
      ...new Set(view.items.filter((item) => item.type === "dynamic_tool").map((item) => item.toolName ?? "")),
    ],
    linkedApprovals: approvalLinks(view).flatMap((link) => (link.toolName === null ? [] : [link.toolName])),
    text: assistantText(view),
  };
}
