// Pure helpers over the hast tree react-markdown renders (no React, no DOM).

/** The parts of a hast node these helpers read and write. */
export interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

const isElement = (node: HastNode | undefined, tagName?: string): node is HastNode =>
  node?.type === "element" && (tagName === undefined || node.tagName === tagName);

const isBlankText = (node: HastNode) => node.type === "text" && !node.value?.trim();

/** All text under a node, in order. */
export function hastText(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  return node.children?.map(hastText).join("") ?? "";
}

function classNames(node: HastNode): string[] {
  const value = node.properties?.className;
  if (Array.isArray(value)) return value.filter((name): name is string => typeof name === "string");
  return typeof value === "string" ? value.split(/\s+/) : [];
}

/** A fenced block's code and `language-*` class from its `<pre>`, or null for any other `<pre>`. */
export function codeBlockFromPre(
  pre: HastNode | undefined,
): { readonly code: string; readonly className: string | undefined } | null {
  const children = pre?.children?.filter((child) => !isBlankText(child)) ?? [];
  const code = children[0];
  if (children.length !== 1 || !isElement(code, "code")) return null;
  const names = classNames(code);
  return { code: hastText(code), className: names.length > 0 ? names.join(" ") : undefined };
}

/** How a list item renders as a checklist row: "done" (a check) or "open" (an empty circle). */
export type ChecklistItemState = "done" | "open";

/** A leading ✓ (U+2713) or ✔ (U+2714), optionally emoji-styled, and one space after it. */
const CHECK_GLYPH = /^[\u2713\u2714]\uFE0F?[ \t]?/;

/** The children an item's text starts in: the item itself, or its first paragraph (loose lists). */
function leadingContent(li: HastNode): HastNode[] | undefined {
  const first = li.children?.find((child) => !isBlankText(child));
  return isElement(first, "p") ? first.children : li.children;
}

/** Removes a GFM task checkbox (and the space after it); returns its state, if there was one. */
function takeTaskCheckbox(li: HastNode): ChecklistItemState | null {
  const content = leadingContent(li);
  if (!content) return null;
  const index = content.findIndex((child) => !isBlankText(child));
  const input = content[index];
  if (!isElement(input, "input") || input.properties?.type !== "checkbox") return null;
  const next = content[index + 1];
  const removeSpace = next?.type === "text" && next.value?.startsWith(" ");
  content.splice(index, 1);
  if (removeSpace && next.value !== undefined) {
    next.value = next.value.slice(1);
    if (next.value === "") content.splice(index, 1);
  }
  return input.properties?.checked === true ? "done" : "open";
}

/** Strips a leading check glyph from an item's text; true if it had one. */
function takeCheckGlyph(li: HastNode): boolean {
  const content = leadingContent(li);
  if (!content) return false;
  const index = content.findIndex((child) => !isBlankText(child));
  const text = content[index];
  if (text?.type !== "text" || text.value === undefined) return false;
  const match = CHECK_GLYPH.exec(text.value.trimStart());
  if (!match) return false;
  text.value = text.value.trimStart().slice(match[0].length);
  if (text.value === "") content.splice(index, 1);
  return true;
}

/** The checklist state of a list item (a GFM task item or a "✓ …" item), stripping its marker. */
export function takeChecklistItemState(li: HastNode): ChecklistItemState | null {
  return takeTaskCheckbox(li) ?? (takeCheckGlyph(li) ? "done" : null);
}

/**
 * Marks checklist rows so the renderers can style them like the mockup's
 * `.done` list: each such `<li>` gets `data-checklist-item="done" | "open"`
 * (its checkbox or ✓ glyph removed), and a list made only of them gets
 * `data-checklist`. Runs after sanitizing, so the attributes survive.
 */
export function markChecklists(node: HastNode): void {
  for (const child of node.children ?? []) markChecklists(child);
  if (node.type !== "element") return;
  if (node.tagName === "li") {
    const state = takeChecklistItemState(node);
    if (state) node.properties = { ...node.properties, dataChecklistItem: state };
  } else if (node.tagName === "ul" || node.tagName === "ol") {
    const items = node.children?.filter((child) => isElement(child, "li")) ?? [];
    if (items.length > 0 && items.every((item) => item.properties?.dataChecklistItem)) {
      node.properties = { ...node.properties, dataChecklist: "" };
    }
  }
}

/** rehype plugin form of {@link markChecklists}. */
export function rehypeChecklists() {
  return (tree: HastNode) => markChecklists(tree);
}
