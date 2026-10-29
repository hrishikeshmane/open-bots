import { describe, expect, it } from "vite-plus/test";

import type { HastNode } from "./hast";
import { MENTION_PROPERTY, rehypeMentions } from "./mentions";

const text = (value: string): HastNode => ({ type: "text", value });
const el = (tagName: string, ...children: HastNode[]): HastNode => ({ type: "element", tagName, properties: {}, children });
const run = (names: ReadonlyArray<string>, tree: HastNode) => {
  rehypeMentions(names)()(tree);
  return tree;
};
const mentions = (node: HastNode): Array<[string, unknown]> =>
  node.type === "element" && node.properties?.[MENTION_PROPERTY] !== undefined
    ? [[node.children?.[0]?.value ?? "", node.properties[MENTION_PROPERTY]]]
    : (node.children ?? []).flatMap(mentions);

describe("mentions of the caption's Bots", () => {
  it("marks whole-word, exact-case names in text, with their index", () => {
    const tree = run(["Account Manager", "Chief"], el("root", el("p", text("Account Manager sent it and Chief flagged it; chief, Chiefs and ChiefX stay."))));
    expect(mentions(tree)).toEqual([
      ["Account Manager", 0],
      ["Chief", 1],
    ]);
    expect((tree.children![0]!.children ?? []).map((child) => child.value ?? `<${child.tagName}>`)).toEqual(["<span>", " sent it and ", "<span>", " flagged it; chief, Chiefs and ChiefX stay."]);
  });

  it("never inside code, inline or fenced, or a link; inside emphasis it does", () => {
    const tree = run(["Chief"], el("root", el("p", el("code", text("Chief")), text(" "), el("strong", text("Chief"))), el("pre", el("code", text("Chief"))), el("p", el("a", el("em", text("ask Chief"))))));
    expect(mentions(tree).map(([name]) => name)).toEqual(["Chief"]);
    expect(tree.children![0]!.children![0]!.children).toEqual([text("Chief")]);
    expect(tree.children![2]!.children![0]!.children![0]!.children).toEqual([text("ask Chief")]);
  });

  it("the longest name wins where names overlap; names only, no regex", () => {
    expect(mentions(run(["Chief", "Chief of Staff"], el("root", text("Chief of Staff and Chief"))))).toEqual([
      ["Chief of Staff", 1],
      ["Chief", 0],
    ]);
    expect(mentions(run(["A.B (beta)"], el("root", text("Ask A.B (beta) or AxB (beta)"))))).toEqual([["A.B (beta)", 0]]);
    expect(mentions(run([], el("root", text("Chief"))))).toEqual([]);
  });

  it("names in other scripts are words too", () => {
    expect(mentions(run(["Ана"], el("root", text("Ана и Анаконда"))))).toEqual([["Ана", 0]]);
  });
});
