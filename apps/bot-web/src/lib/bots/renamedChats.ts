/**
 * The side chats the owner renamed in this browser (docs/hld/side-chats.md): a renamed chat never
 * takes its title from its first message, even when the owner chose a name like "New chat 2".
 * A chat with another name never does anyway (bot-kit `firstMessageTitle`); this covers the one
 * name that reads like OpenBots' own. Local only, the newest 200 (localStorage
 * `openbots.renamedChats.v1`); a storage that throws keeps them for this tab.
 */
const KEY = "openbots.renamedChats.v1";
const MAX = 200;

let memory: ReadonlyArray<string> | null = null;

function read(): ReadonlyArray<string> {
  if (memory !== null) return memory;
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "[]");
    memory = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string").slice(-MAX) : [];
  } catch {
    memory = [];
  }
  return memory;
}

/** The owner named this chat (Rename). */
export function markChatRenamed(threadId: string): void {
  const next = [...read().filter((id) => id !== threadId), threadId].slice(-MAX);
  memory = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    // Kept for this tab.
  }
}

export function wasChatRenamed(threadId: string): boolean {
  return read().includes(threadId);
}

/** Tests: forget what was read. */
export function resetRenamedChatsForTest(): void {
  memory = null;
}
