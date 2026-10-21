/**
 * Safety: voice never reaches the cards that answer for you. Dictation only writes the draft and
 * Read aloud only speaks; neither may import (directly or through anything it imports) the code
 * that answers an approval or a question or sends a draft card. This walks the static import graph
 * of every source file under features/voice (relative and `~/` imports inside apps/bot-web/src,
 * dynamic `import()` and `export … from` too) and fails on any card responder.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../..");
const rel = (file: string) => relative(src, file).split("\\").join("/");

/** The card responders, by path. */
const FORBIDDEN_PATHS: ReadonlyArray<RegExp> = [
  /^features\/chat\/useChat\.tsx?$/,
  /^features\/chat\/DecisionDock\.tsx$/,
  /(^|\/)PendingApproval[^/]*$/,
  /(^|\/)PendingUserInput[^/]*$/,
  /(^|\/)DraftCard[^/]*$/,
  /^features\/chat\/approvalClaims\.ts$/,
  /^features\/chat\/AppRequestRow\.tsx$/,
  /^features\/chat\/ProposalRow\.tsx$/,
];
/** And any file that calls one, by what its source says. */
const FORBIDDEN_WORDS = /\b(respondToApproval|answerQuestion|dismissQuestion)\b/;

const SPECIFIERS = /(?:\bimport\s*(?:type\s+)?(?:[^'"()]*?\bfrom\s*)?|\bexport\s+(?:type\s+)?[^'"()]*?\bfrom\s*|\bimport\s*\(\s*)["']([^"']+)["']/g;
const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith("~/") ? join(src, specifier.slice(2)) : specifier.startsWith(".") ? resolve(dirname(from), specifier) : null;
  if (base === null) return null;
  for (const extension of EXTENSIONS) {
    const candidate = base + extension;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Every file reachable from `roots`, and the first chain that reaches each. */
function walk(roots: ReadonlyArray<string>): Map<string, ReadonlyArray<string>> {
  const seen = new Map<string, ReadonlyArray<string>>();
  const queue = roots.map((root) => [root] as ReadonlyArray<string>);
  while (queue.length > 0) {
    const chain = queue.shift()!;
    const file = chain.at(-1)!;
    if (seen.has(file)) continue;
    seen.set(file, chain);
    if (!/\.tsx?$/.test(file)) continue;
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(SPECIFIERS)) {
      const target = resolveImport(file, match[1]!);
      if (target !== null && target.startsWith(src) && !seen.has(target)) queue.push([...chain, target]);
    }
  }
  return seen;
}

function violations(reached: Map<string, ReadonlyArray<string>>): ReadonlyArray<string> {
  return [...reached]
    .filter(([file]) => FORBIDDEN_PATHS.some((pattern) => pattern.test(rel(file))) || FORBIDDEN_WORDS.test(readFileSync(file, "utf8")))
    .map(([, chain]) => chain.map(rel).join(" → "));
}

/** features/voice's source files (its tests may import the composer to drive it). */
function voiceSources(): ReadonlyArray<string> {
  const files: Array<string> = [];
  const visit = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) visit(path);
      else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(path);
    }
  };
  visit(here);
  return files;
}

describe("voice's import graph", () => {
  it("never reaches a card responder", () => {
    const roots = voiceSources();
    expect(roots.map(rel)).toEqual(expect.arrayContaining(["features/voice/register.ts", "features/voice/useDictation.ts", "features/voice/readAloud.ts", "features/voice/VoiceRow.tsx"]));
    expect(violations(walk(roots))).toEqual([]);
  });

  it("(control) the walker does find a responder where there is one", () => {
    const chat = walk([join(src, "features/chat/ChatView.tsx")]);
    expect([...chat.keys()].map(rel)).toContain("features/chat/useChat.ts");
    expect(violations(chat).length).toBeGreaterThan(0);
    // `~/` imports resolve too, and a file is caught by what it says as well as by its name.
    const words = [...chat.keys()].filter((file) => FORBIDDEN_WORDS.test(readFileSync(file, "utf8"))).map(rel);
    expect(words.length).toBeGreaterThan(0);
  });

  it("(control) the voice files are reached from the composer, not the other way round", () => {
    const composer = walk([join(src, "features/chat/Composer.tsx")]);
    expect([...composer.keys()].map(rel)).toEqual(expect.arrayContaining(["features/voice/useDictation.ts", "features/voice/webSpeech.ts"]));
  });
});
