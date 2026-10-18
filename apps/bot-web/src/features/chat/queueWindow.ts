/** Up to this many queued messages show in full; more collapse behind a "+N more queued" row. */
export const QUEUE_COLLAPSE_AFTER = 5;
/** The newest messages a collapsed tray still shows (with the summary row, five rows in all). */
export const QUEUE_VISIBLE = 4;

export interface QueueWindow {
  /** More than QUEUE_COLLAPSE_AFTER: the tray offers "+N more queued" / "Show fewer". */
  readonly collapsible: boolean;
  /** How many of the oldest are hidden now (0 when expanded or short). Render from this index. */
  readonly hidden: number;
  /**
   * Rows from this index may rise in when they mount: a newly queued message is always the
   * newest. Older ones only ever appear by being revealed (Show more, or the queue shrinking),
   * and those appear at once.
   */
  readonly enterFrom: number;
}

export function queueWindow(count: number, expanded: boolean): QueueWindow {
  const collapsible = count > QUEUE_COLLAPSE_AFTER;
  return {
    collapsible,
    hidden: collapsible && !expanded ? count - QUEUE_VISIBLE : 0,
    enterFrom: Math.max(0, count - QUEUE_VISIBLE),
  };
}
