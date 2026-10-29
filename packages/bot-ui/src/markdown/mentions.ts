// Mentions of the Bots a "Messages from …" caption named (DESIGN §7): a rehype step over text
// nodes only (never inside code), pure (no React, no DOM).
import type { HastNode } from "./hast";

/** The property our mention spans carry: the mention's index in the names given. */
export const MENTION_PROPERTY = "dataBotMention";

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Not part of a word on either side: a letter, a digit, a joiner or `_` would continue it. */
const BEFORE = "(?<![\\p{L}\\p{M}\\p{N}_])";
const AFTER = "(?![\\p{L}\\p{M}\\p{N}_])";
// A link keeps reading as a link: a coloured name with a face inside it would not.
const SKIP = new Set(["a", "code", "pre", "script", "style"]);

/**
 * A rehype plugin: each whole-word, exact-case mention of one of `names` in a text node becomes
 * `<span dataBotMention={index}>name</span>`. The longest name wins where two overlap
 * ("Chief" inside "Chief of Staff"). Code, inline or fenced, and links are never touched.
 */
export function rehypeMentions(names: ReadonlyArray<string>) {
  const usable = names.map((name, index) => ({ name: name.trim(), index })).filter((entry) => entry.name !== "");
  const byName = new Map(usable.map((entry) => [entry.name, entry.index]));
  const pattern =
    usable.length === 0
      ? null
      : new RegExp(`${BEFORE}(?:${usable.map((entry) => entry.name).sort((a, b) => b.length - a.length).map(escape).join("|")})${AFTER}`, "gu");
  const split = (value: string): HastNode[] | null => {
    if (pattern === null) return null;
    const out: HastNode[] = [];
    let last = 0;
    for (const match of value.matchAll(pattern)) {
      const start = match.index;
      if (start > last) out.push({ type: "text", value: value.slice(last, start) });
      out.push({ type: "element", tagName: "span", properties: { [MENTION_PROPERTY]: byName.get(match[0]) }, children: [{ type: "text", value: match[0] }] });
      last = start + match[0].length;
    }
    if (out.length === 0) return null;
    if (last < value.length) out.push({ type: "text", value: value.slice(last) });
    return out;
  };
  const walk = (node: HastNode) => {
    if (!node.children || (node.type === "element" && SKIP.has(node.tagName ?? ""))) return;
    node.children = node.children.flatMap((child) => {
      if (child.type === "text") return split(child.value ?? "") ?? [child];
      walk(child);
      return [child];
    });
  };
  return () => (tree: HastNode) => walk(tree);
}
