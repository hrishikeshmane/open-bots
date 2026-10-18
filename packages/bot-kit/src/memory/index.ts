/**
 * @open-bots/bot-kit/memory: a Bot's memory files as the details pane shows them. Pure.
 *
 *   files      which paths are memory and whether the pane may edit them (one rule)
 *   entries    a file's facts (list items, paragraphs) with stable hashes
 *   ledger     "learned today" from first-seen entry hashes (T3 has no file times)
 *   conflict   save checks and a three-way merge (the Bot may write while you edit)
 *   escape     the `@` imports a user edit adds are written `\@` (F2's escape)
 */
export * from "./files.ts";
export * from "./entries.ts";
export * from "./ledger.ts";
export * from "./conflict.ts";
export * from "./escape.ts";
