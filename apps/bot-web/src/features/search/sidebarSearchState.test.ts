/**
 * The sidebar search's groups and keys (shell design §1): Bots as their roster rows, then the
 * message hits, then See all results; the highlight follows its option when late hits arrive; ↑/↓
 * wrap, ↵ opens, Esc clears and a second Esc leaves the field.
 */
import { seeAllTarget } from "@open-bots/bot-kit/search";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { activeIndexOf, searchFieldKey, sidebarOptions, sidebarSearch } from "./sidebarSearchState";

const rows = new Map([
  ["inbox", { slug: "inbox", name: "Inbox Triage" }],
  ["chief", { slug: "chief", name: "Chief of Staff" }],
]);
const hit = (key: string) => ({ key });

afterEach(() => {
  sidebarSearch.clear();
  sidebarSearch.setKeys([]);
});

describe("sidebarOptions", () => {
  it("lists Bots (their roster rows), then Messages, then See all results", () => {
    const options = sidebarOptions({ bots: [{ slug: "chief" }, { slug: "inbox" }], messages: [hit("a"), hit("b")], seeAll: seeAllTarget("in") }, (slug) => rows.get(slug));
    expect(options.map((option) => option.key)).toEqual(["bot:chief", "bot:inbox", "message:a", "message:b", "see-all"]);
    expect(options[0]).toMatchObject({ kind: "bot", row: { name: "Chief of Staff" } });
    expect(options.at(-1)).toMatchObject({ kind: "see-all", target: { to: "/bots/search", search: { q: "in" } } });
  });

  it("lists the group chats it names after the Bots and before the messages", () => {
    const options = sidebarOptions({ bots: [{ slug: "inbox" }], rooms: [{ slug: "offsite" }], messages: [hit("a")], seeAll: seeAllTarget("in") }, (slug) => rows.get(slug));
    expect(options.map((option) => option.key)).toEqual(["bot:inbox", "room:offsite", "message:a", "see-all"]);
    expect(options[1]).toMatchObject({ kind: "room", room: { slug: "offsite" } });
  });

  it("lists the group chats' message hits after the Bot-chat hits, keyed by room and message, before See all results", () => {
    const roomMessages = [{ room: "offsite", id: "rm_2" }, { room: "launch", id: "rm_1" }];
    const options = sidebarOptions({ bots: [], rooms: [], messages: [hit("a")], roomMessages, seeAll: seeAllTarget("cheapest") }, (slug) => rows.get(slug));
    expect(options.map((option) => option.key)).toEqual(["message:a", "room-message:offsite:rm_2", "room-message:launch:rm_1", "see-all"]);
    expect(options[1]).toMatchObject({ kind: "room-message", hit: { room: "offsite", id: "rm_2" } });
    // A group chat hit alone (no Bot chat matched) still lists, and ↵ opens it.
    const alone = sidebarOptions({ bots: [], messages: [], roomMessages: [roomMessages[0]!], seeAll: seeAllTarget("cheapest") }, (slug) => rows.get(slug)).map((option) => option.key);
    expect(searchFieldKey("Enter", { query: "cheapest", keys: alone, highlight: null })).toEqual({ kind: "open", key: "room-message:offsite:rm_2" });
  });

  it("leaves out a Bot with no roster row (a hidden one) and See all with nothing typed", () => {
    const options = sidebarOptions({ bots: [{ slug: "hidden" }, { slug: "inbox" }], messages: [], seeAll: null }, (slug) => rows.get(slug));
    expect(options.map((option) => option.key)).toEqual(["bot:inbox"]);
  });

  it("keeps the options on screen in place as a late hit joins (it joins below them)", () => {
    const before = sidebarOptions({ bots: [{ slug: "inbox" }], messages: [hit("a")], seeAll: seeAllTarget("in") }, (slug) => rows.get(slug)).map((option) => option.key);
    const after = sidebarOptions({ bots: [{ slug: "inbox" }], messages: [hit("a"), hit("b")], seeAll: seeAllTarget("in") }, (slug) => rows.get(slug)).map((option) => option.key);
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
    // The highlight follows its option, not its index.
    expect(activeIndexOf(after, "message:a")).toBe(1);
    expect(activeIndexOf(after, "gone")).toBe(0);
    expect(activeIndexOf(after, null)).toBe(0);
  });
});

describe("searchFieldKey", () => {
  const keys = ["bot:inbox", "message:a", "see-all"];
  it("moves the highlight with ↑/↓, wrapping, and ↵ opens the highlighted option", () => {
    expect(searchFieldKey("ArrowDown", { query: "in", keys, highlight: null })).toEqual({ kind: "highlight", key: "message:a" });
    expect(searchFieldKey("ArrowDown", { query: "in", keys, highlight: "see-all" })).toEqual({ kind: "highlight", key: "bot:inbox" });
    expect(searchFieldKey("ArrowUp", { query: "in", keys, highlight: null })).toEqual({ kind: "highlight", key: "see-all" });
    expect(searchFieldKey("Enter", { query: "in", keys, highlight: "message:a" })).toEqual({ kind: "open", key: "message:a" });
    expect(searchFieldKey("Enter", { query: "in", keys, highlight: null })).toEqual({ kind: "open", key: "bot:inbox" });
  });

  it("clears on Esc, then leaves the field on a second Esc", () => {
    expect(searchFieldKey("Escape", { query: "in", keys, highlight: null })).toEqual({ kind: "clear" });
    expect(searchFieldKey("Escape", { query: "", keys: [], highlight: null })).toEqual({ kind: "blur" });
  });

  it("leaves typing and the arrows alone with nothing to pick", () => {
    expect(searchFieldKey("a", { query: "in", keys, highlight: null })).toBeNull();
    expect(searchFieldKey("ArrowDown", { query: "", keys: [], highlight: null })).toBeNull();
    expect(searchFieldKey("Enter", { query: "zz", keys: [], highlight: null })).toBeNull();
  });
});

describe("the store", () => {
  it("starts a new query's highlight at the top, and ↵ calls the results' opener", () => {
    sidebarSearch.setQuery("in");
    sidebarSearch.setHighlight("message:a");
    sidebarSearch.setQuery("inb");
    expect(sidebarSearch.get()).toMatchObject({ query: "inb", highlight: null });
    const opened: Array<string> = [];
    const stop = sidebarSearch.setOpener((key) => opened.push(key));
    sidebarSearch.open("see-all");
    stop();
    sidebarSearch.open("bot:inbox");
    expect(opened).toEqual(["see-all"]);
  });
});
