/**
 * The sync rule for the copied banner files (research 29 WP4, arena A): our code uses a copied
 * file's parts (`ComposerBanner.Attachment`, `Root`, `Scroll`), never its layout policy. T3 rewrote
 * `ComposerBannerStack` (#25401) and the docks broke with it, so nothing in bot-web imports it: the
 * copy stays only for what upstream builds on it (`NoticeText`), and a bump's `sync-ui update` is safe.
 * Any spelling counts: the package path, a relative or `~/` path into bot-ui's sources, `export … from`
 * and `import()` (review WP4 r1).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const src = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const stack = resolve(src, "../../../packages/bot-ui/src/chat/ComposerBannerStack");

const SPECIFIERS = /(?:\bimport\s*(?:type\s+)?(?:[^'"()]*?\bfrom\s*)?|\bexport\s+(?:type\s+)?[^'"()]*?\bfrom\s*|\bimport\s*\(\s*)["']([^"']+)["']/g;

/** Whether a source file at `file` reaches the copied stack through any of its imports or re-exports. */
function importsStack(file: string, source: string): boolean {
  return [...source.matchAll(SPECIFIERS)].some(([, specifier = ""]) => {
    if (/^@open-bots\/bot-ui\/chat\/ComposerBannerStack(\.tsx?)?$/.test(specifier)) return true;
    const base = specifier.startsWith("~/") ? join(src, specifier.slice(2)) : specifier.startsWith(".") ? resolve(dirname(file), specifier) : null;
    return base !== null && base.replace(/\.tsx?$/, "") === stack;
  });
}

function sources(dir: string): Array<string> {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("the docks and the copied banner stack", () => {
  it("catches every spelling of an import of it", () => {
    const here = join(src, "features/chat/Example.tsx");
    const relativeStack = relative(dirname(here), stack);
    for (const line of [
      'import { NoticeText } from "@open-bots/bot-ui/chat/ComposerBannerStack";',
      'import type { ComposerBannerStackItem } from "@open-bots/bot-ui/chat/ComposerBannerStack.tsx";',
      'export { NoticeText } from "@open-bots/bot-ui/chat/ComposerBannerStack";',
      'export * from "@open-bots/bot-ui/chat/ComposerBannerStack";',
      'const stack = await import("@open-bots/bot-ui/chat/ComposerBannerStack");',
      `import { NoticeText } from "${relativeStack}";`,
      `export { NoticeText } from "${relativeStack}.tsx";`,
    ]) {
      expect(importsStack(here, line), line).toBe(true);
    }
    expect(importsStack(here, 'import { ComposerBanner } from "@open-bots/bot-ui/chat/ComposerBanner";')).toBe(false);
  });

  it("nothing in bot-web imports ComposerBannerStack", () => {
    const importers = sources(src).filter((file) => importsStack(file, readFileSync(file, "utf8")));
    expect(importers.map((file) => relative(src, file))).toEqual([]);
  });
});
