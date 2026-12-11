// Copied from T3 Code apps/web/src/components/ui/anchoredCopyToast.ts @ 4a68c84103 by scripts/sync-ui.mjs.
// Do not edit: run `npm run sync-ui -- update` after a T3 bump. See ../../SYNC.md.
import type { RefObject } from "react";
import { msg } from "../lib/gt";

import { m } from "../lib/messages";
import { anchoredToastManager } from "./toast";

export const ANCHORED_COPY_TOAST_TIMEOUT_MS = 1000;

export function showAnchoredCopyErrorToast(ref: RefObject<HTMLButtonElement | null>, error: Error) {
  if (!ref.current) return;
  anchoredToastManager.add({
    type: "error",
    positionerProps: {
      anchor: ref.current,
    },
    title: m(msg("Failed to copy")),
    description: error.message,
  });
}