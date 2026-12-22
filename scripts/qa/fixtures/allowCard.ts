// Allow once on a card, for a script that answers what it sees: a Bot's permission level or saved
// rule may answer the same card first (the launcher's rulesAnswerer.mjs, a moment after it is
// asked), and the server takes one answer only. Exactly that refusal means "already settled", and
// then the launcher's own record must say who did it: anything else is thrown, never swallowed.
import { closerOf } from "../../../apps/openbots/src/control/closers.mjs";
import { controlPaths } from "../../../apps/openbots/src/control/config.mjs";
import { levelUses } from "../../../apps/openbots/src/control/permissions.mjs";
import { resolveLayout } from "../../../apps/openbots/src/paths.mjs";

export interface AskedCard {
  /** The dev launcher's state folder. */
  readonly state: string;
  readonly botId: string;
  readonly threadId: string;
  readonly requestId: string;
}

/** Who the launcher's records say answered the card ("level:important", "rule", "away", "terminal"), or null. */
export function settledBy({ state, botId, threadId, requestId }: AskedCard): string | null {
  const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { env: {} });
  const use = levelUses(paths, botId, { threadId }).find((entry: { requestId: string }) => entry.requestId === requestId);
  return use?.ruleId ?? closerOf(paths, botId, requestId);
}

/** Answers the card with `respond`: "script" when that answer was taken, else who had settled it just before. */
export async function allowCard(card: AskedCard, respond: () => Promise<unknown>): Promise<string> {
  try {
    await respond();
    return "script";
  } catch (error) {
    if ((error as { message?: unknown } | null)?.message !== `Runtime request ${card.requestId} is resolved.`) throw error;
    const by = settledBy(card);
    if (by === null) throw new Error(`${card.requestId} was answered by nobody the launcher knows of`, { cause: error });
    return `${by}, just before this script`;
  }
}
