// Copied from T3 Code apps/web/src/hooks/useSoftwareKeyboardOpen.ts @ 295a0a7332 by scripts/sync-ui.mjs.
// Do not edit: run `npm run sync-ui -- update` after a T3 bump. See ../../SYNC.md.
import { useSyncExternalStore } from "react";

import { isElectron } from "../lib/env";
import { createSoftwareKeyboardStore } from "../lib/softwareKeyboard";

const store = createSoftwareKeyboardStore(
  typeof window === "undefined" ? undefined : window,
  isElectron,
);

function getServerSnapshot() {
  return false;
}

export function useSoftwareKeyboardOpen() {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, getServerSnapshot);
}