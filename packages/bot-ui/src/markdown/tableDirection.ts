import { textDirection } from "../lib/textDirection";

interface HastNode {
  readonly type?: string;
  readonly tagName?: string;
  readonly value?: string;
  properties?: Record<string, unknown>;
  readonly children?: ReadonlyArray<HastNode>;
}

const words = (node: HastNode): string => (node.type === "text" ? (node.value ?? "") : node.tagName === "code" ? " " : `${(node.children ?? []).map(words).join("")}${node.tagName === "th" ? " " : ""}`);

/**
 * A table's columns run the way its header row reads: names, links and numbers in the cells are often
 * Latin in a Hebrew or Arabic table, and by most of its words (rehypeTextDirection, which runs after
 * this and keeps a direction already set) its first column stood at the wrong end.
 */
export function rehypeTableDirection() {
  return (tree: HastNode) => {
    for (const table of tree.children ?? []) {
      if (table.tagName !== "table" || table.properties?.dir !== undefined) continue;
      const head = table.children?.find((child) => child.tagName === "thead");
      const dir = head === undefined ? undefined : textDirection(words(head));
      if (dir) table.properties = { ...table.properties, dir };
    }
  };
}
