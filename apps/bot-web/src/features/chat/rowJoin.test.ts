import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

import { joinsAbove, rowJoins } from "./rowJoin";

const reply = (id: string, continues = true) => ({ kind: "assistant", key: `assistant:${id}`, itemId: id, runId: "r1", text: id, streaming: false, attachments: [], header: null, continues }) as unknown as BotFeedRow;
const mine = (id: string, reaction = false) => ({ kind: "user", key: `user:${id}`, messageId: id, text: id, local: null, ...(reaction ? { reaction: { emoji: "👍" } } : {}) }) as unknown as BotFeedRow;
const firstRun = (id: string) => ({ kind: "first-run", key: `first-run:${id}`, bubble: { id, text: id }, entrance: false, header: null, continues: true }) as unknown as BotFeedRow;
const steps = { kind: "steps", key: "steps:1", continues: true } as unknown as BotFeedRow;

describe("which bubbles join", () => {
  it("replies of one turn, your messages in a row and first-run lines join the one above", () => {
    expect(joinsAbove(reply("b"), reply("a"))).toBe(true);
    expect(joinsAbove(mine("b"), mine("a"))).toBe(true);
    expect(joinsAbove(firstRun("noticed"), firstRun("hello"))).toBe(true);
  });

  it("a new turn's reply, a reply after something else, and the first row do not", () => {
    expect(joinsAbove(reply("b", false), reply("a"))).toBe(false);
    expect(joinsAbove(reply("b"), steps)).toBe(false);
    expect(joinsAbove(reply("b"), mine("a"))).toBe(false);
    expect(joinsAbove(mine("a"), reply("b"))).toBe(false);
    expect(joinsAbove(reply("a"), null)).toBe(false);
  });

  it("the first run's card of jobs and its bring-in offer are no bubbles", () => {
    expect(joinsAbove(firstRun("jobs"), firstRun("noticed"))).toBe(false);
    expect(joinsAbove(firstRun("imported"), firstRun("bring-in"))).toBe(false);
    expect(joinsAbove(firstRun("bring-in"), firstRun("jobs"))).toBe(false);
  });

  it("names the rows the next row joins, and asks for a reaction only there", () => {
    const rows = [mine("a", true), reply("b", false), reply("c"), reply("d"), mine("e", true), mine("f")];
    const asked: Array<string> = [];
    const joins = rowJoins(rows, (row) => {
      asked.push(row.key);
      return row.kind === "user" && row.reaction !== undefined;
    });
    expect([...joins.joinsNext]).toEqual(["assistant:b", "assistant:c", "user:e"]);
    expect([...joins.reacted]).toEqual(["user:e"]);
    expect(asked).toEqual(["assistant:b", "assistant:c", "user:e"]);
  });

  it("is the same empty answer for a feed with no joined bubbles", () => {
    expect(rowJoins([mine("a"), reply("b", false)], () => true)).toBe(rowJoins([], () => true));
  });
});

// The rule this module exists for: a `:has()` on a feed row restyles the whole feed on every change.
describe("the feed's row rules in theme.css", () => {
  const theme = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../../packages/bot-ui/src/styles/theme.css"), "utf8");
  const rules = theme.replace(/\/\*[\s\S]*?\*\//g, "");

  it("never select a row by what it has or what follows it", () => {
    const offenders = rules.split("}").map((rule) => rule.split("{")[0]!.trim()).filter((selector) => selector.includes("[data-row") && selector.includes(":has("));
    expect(offenders).toEqual([]);
  });

  it("join bubbles by the attributes Feed writes", () => {
    for (const kind of ["assistant", "user", "first-run"]) {
      expect(rules).toContain(`[data-row="${kind}"][data-joined] [data-message-target]`);
      expect(rules).toContain(`[data-row="${kind}"][data-joins-next] [data-message-target]`);
    }
    expect(rules).toContain(`[data-row="assistant"][data-reacted] + [data-joined]`);
    expect(rules).toContain(`[data-row="user"][data-reacted] + [data-joined]`);
  });
});
