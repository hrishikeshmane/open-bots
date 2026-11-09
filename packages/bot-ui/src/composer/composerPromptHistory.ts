/**
 * ↑/↓ through what you sent before: an adapted port of T3's
 * components/chat/composerPromptHistory.ts. `stepComposerPromptHistory` is upstream's; entries come
 * from the chat's own sent texts (the host strips what it added, like a quote's lines), with T3's
 * rules: empty ones dropped, a repeat of the one before folded into it.
 */
export interface ComposerPromptHistoryEntry {
  readonly id: string;
  readonly prompt: string;
}

export interface ComposerPromptHistoryPosition {
  readonly entryId: string;
  readonly recalled: string;
}

interface ComposerPromptHistoryStep {
  readonly position: ComposerPromptHistoryPosition | null;
  readonly prompt: string;
}

function findActive(entries: ReadonlyArray<ComposerPromptHistoryEntry>, position: ComposerPromptHistoryPosition): number {
  const byId = entries.findIndex((entry) => entry.id === position.entryId);
  if (byId >= 0) return byId;
  return entries.findLastIndex((entry) => entry.prompt === position.recalled);
}

/** Oldest first; `recallable` turns a sent text into what ↑ gives back ("" leaves it out). */
export function buildComposerPromptHistoryEntries(texts: ReadonlyArray<string>, recallable: (text: string) => string = (text) => text): ComposerPromptHistoryEntry[] {
  const entries: ComposerPromptHistoryEntry[] = [];
  texts.forEach((text, index) => {
    const prompt = recallable(text).trim();
    if (prompt.length === 0) return;
    const previous = entries[entries.length - 1];
    if (previous && previous.prompt === prompt) {
      entries[entries.length - 1] = { id: String(index), prompt };
      return;
    }
    entries.push({ id: String(index), prompt });
  });
  return entries;
}

export function stepComposerPromptHistory(input: {
  readonly direction: "backward" | "forward";
  readonly entries: ReadonlyArray<ComposerPromptHistoryEntry>;
  readonly position: ComposerPromptHistoryPosition | null;
  readonly currentPrompt: string;
}): ComposerPromptHistoryStep | null {
  const { entries, position, currentPrompt } = input;
  const activeIndex = position && position.recalled === currentPrompt ? findActive(entries, position) : -1;

  if (input.direction === "backward") {
    if (activeIndex < 0 && currentPrompt.length > 0) return null;
    const entry = entries[activeIndex < 0 ? entries.length - 1 : activeIndex - 1];
    if (!entry) return null;
    return { position: { entryId: entry.id, recalled: entry.prompt }, prompt: entry.prompt };
  }

  if (activeIndex < 0) return null;
  const entry = entries[activeIndex + 1];
  if (!entry) return { position: null, prompt: "" };
  return { position: { entryId: entry.id, recalled: entry.prompt }, prompt: entry.prompt };
}
