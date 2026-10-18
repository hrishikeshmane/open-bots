// Adapted from T3 Code apps/web/src/lib/utils.ts (see ../../SYNC.md).
// Kept: cn() with the same tailwind-merge config, platform helpers, randomUUID.
// Dropped: newProjectId/newThreadId/newDraftId/newMessageId, which import T3 app
// stores. Use the branded constructors from @open-bots/t3-adapter/ids instead.
// T3's shared helpers come through the adapter (the only @t3tools importer).
import { isMacPlatform } from "@open-bots/t3-adapter/shared/keybindings";
import { type CxOptions, cx } from "class-variance-authority";
import * as Hex from "effect/encoding/Hex";
import { extendTailwindMerge } from "tailwind-merge";

// The theme's extra font sizes (styles/theme.css). Unregistered, tailwind-merge
// reads text-2xs as a colour and drops it next to text-muted-foreground.
const twMerge = extendTailwindMerge({ extend: { theme: { text: ["2xs", "3xs", "4xs", "5xs"] } } });

export function cn(...inputs: CxOptions) {
  return twMerge(cx(inputs));
}

export { isMacPlatform };

export function isWindowsPlatform(platform: string): boolean {
  return /^win(dows)?/i.test(platform);
}

export function normalizeSearchText(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function randomUUID(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Hex.encode(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
