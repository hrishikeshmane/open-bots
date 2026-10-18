/**
 * What a person did on a card that is still waiting (a destination confirmed, the full request
 * read or open), kept per request id outside React, so a remount keeps it: the decisions dock
 * remounts its cards when the layout changes (desktop ↔ phone) or the stack reorders, and a
 * confirm lost there left Send disabled with nothing to say why (QA v0.4 bug 1). Page memory only;
 * the oldest entries go past `LIMIT`.
 */
import { useCallback, useState } from "react";

const LIMIT = 200;
const memory = new Map<string, unknown>();

function remember(key: string, value: unknown): void {
  memory.delete(key);
  memory.set(key, value);
  while (memory.size > LIMIT) memory.delete(memory.keys().next().value!);
}

/** `useState`, remembered under `key` (null: plain state) across unmounts. */
export function useCardMemory<T>(key: string | null, initial: T): readonly [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => (key !== null && memory.has(key) ? (memory.get(key) as T) : initial));
  const set = useCallback(
    (next: T) => {
      if (key !== null) remember(key, next);
      setValue(next);
    },
    [key],
  );
  return [value, set] as const;
}

/** Tests only. */
export function forgetCardMemory(): void {
  memory.clear();
}
