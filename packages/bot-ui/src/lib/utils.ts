// Adapted from T3 Code apps/web/src/lib/utils.ts (see ../../SYNC.md).
// Kept: cn() with the same tailwind-merge config, platform helpers, randomUUID.
// Dropped: newProjectId/newThreadId/newDraftId/newMessageId, which import T3 app
// stores. Use the branded constructors from @open-bots/t3-adapter/ids instead.
// T3's shared helpers come through the adapter (the only @t3tools importer).
import { isMacPlatform } from "@open-bots/t3-adapter/shared/keybindings";
import { type CxOptions, cx } from "class-variance-authority";
import * as Hex from "effect/encoding/Hex";
import { extendTailwindMerge } from "tailwind-merge";

/** The type scale (styles/theme.css): `text-13` is 13px at the browser's default text size, in rem. */
export const TYPE_SCALE = ["9", "10", "10.5", "11", "11.5", "12", "12.5", "13", "13.5", "14", "14.5", "15", "15.5", "16", "17", "18", "19", "20", "22", "24", "28", "34"] as const;

// Register extra font sizes and background images (styles/theme.css) so tailwind-merge does not
// treat text-2xs, text-13 or bg-composer-seam-below as colors.
const twMerge = extendTailwindMerge({
  extend: {
    theme: { text: ["2xs", "3xs", "4xs", "5xs", ...TYPE_SCALE] },
    classGroups: { "bg-image": [{ bg: ["composer-seam-below", "composer-seam-above"] }] },
  },
});

/**
 * A class whose one modifier is a breakpoint, or `touch:` (theme.css: a phone's width or a coarse
 * pointer): `sm:h-8`, `max-md:px-2`, `touch:h-11` (not `sm:hover:…`).
 */
const BREAKPOINT_ONLY = /^(?:(?:max-)?(?:sm|md|lg|xl|2xl)|touch):(?![^[]*:)/;
const HAS_BREAKPOINT = /(?:^|\s)(?:(?:max-)?(?:sm|md|lg|xl|2xl)|touch):/;
/** No modifier outside brackets (`h-9`, `[--x:y]`, `size-[calc(1px+2px)]`). */
const unprefixed = (name: string) => !name.replace(/\[[^\]]*\]/g, "").includes(":");
const merged = new Map<string, string>();

/**
 * T3's cn (clsx + tailwind-merge), plus one rule at the boundary between arguments: a class a
 * later argument sets with no modifier replaces an earlier argument's breakpoint-only class of
 * the same kind. A primitive's `h-9 sm:h-8` then gives way to a caller's `h-11` at every width;
 * tailwind-merge alone keeps `sm:h-8`, which wins from 640px up. Inside one argument (a cva
 * string: base plus variant) nothing changes, so the copies render as upstream.
 */
export function cn(...inputs: CxOptions) {
  const parts = inputs.map((input) => cx(input)).filter((part) => part !== "");
  if (parts.length < 2 || !parts.slice(0, -1).some((part) => HAS_BREAKPOINT.test(part))) return twMerge(parts.join(" "));
  const key = parts.join("\n");
  const known = merged.get(key);
  if (known !== undefined) return known;
  const later: Array<string> = [];
  const kept = [...parts]
    .reverse()
    .map((part) => {
      const names = part.split(/\s+/).filter(Boolean);
      const survivors = names.filter((name) => {
        if (!BREAKPOINT_ONLY.test(name)) return true;
        const base = name.slice(name.indexOf(":") + 1);
        return !later.some((other) => twMerge(`${base} ${other}`) === other);
      });
      later.push(...names.filter(unprefixed));
      return survivors.join(" ");
    })
    .reverse();
  const result = twMerge(kept.join(" "));
  if (merged.size > 2_000) merged.clear();
  merged.set(key, result);
  return result;
}

export { isMacPlatform };

export function isWindowsPlatform(platform: string): boolean {
  return /^win(dows)?/i.test(platform);
}

export function normalizeSearchText(value: string): string {
  return (
    value
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      // A Greek final sigma matches its medial form, so a prefix ending in σ finds the word (upstream #47415).
      .replace(/ς/g, "σ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

export function randomUUID(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Hex.encode(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
