// @vitest-environment jsdom
/**
 * The search boxes' data (⌘K's Messages group, the search page, and G1's sidebar search): Bots by
 * name, group chats by name, then message hits that hold their places when a late answer ranks others first (T3 #24343).
 * `useMessageSearch` is stubbed: what T3 answers is the adapter's and bot-kit's to test.
 */
import type { MessageResult } from "@open-bots/bot-kit/search";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { MessageSearch, SearchBotEntry } from "./useMessageSearch";
import type { RoomMessageSearch, RoomSearchHit } from "./useRoomSearch";
import { useSearchOverview, type SearchOverviewOptions, type SearchOverviewState } from "./useSearchOverview";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (slug: string, name: string, hidden = false): SearchBotEntry => ({ slug, name, projectId: `p-${slug}`, homeThreadId: `t-${slug}`, record: { slug, spec: { name, description: "" }, state: { placement: { hidden } } } as never });
const BOTS = [bot("inbox", "Inbox Triage"), bot("chief", "Chief of Staff"), bot("inbox-old", "Inbox Archive", true)];
const result = (key: string): MessageResult<SearchBotEntry> => ({ key, threadId: key, projectId: "p-inbox", bot: BOTS[0]!, home: false, projectTitle: null, source: "user", snippet: "the zephyr invoice", at: null, messageId: `m-${key}`, quality: 1 });

let answer: MessageSearch = { environmentId: null, status: "idle", query: "", results: [], error: null };
const ROOMS = [
  { slug: "offsite", name: "Lisbon offsite", purpose: null },
  { slug: "launch", name: "Launch crew", purpose: "Ship the inbox" },
];
vi.mock("../../lib/rooms", () => ({ useRooms: () => ({ status: "ready", rooms: ROOMS }) }));
let roomAnswer: RoomMessageSearch = { status: "idle", query: "", results: [] };
const roomQueries: Array<string> = [];
const roomHit = (id: string, room = "offsite"): RoomSearchHit => ({ room, roomName: room === "offsite" ? "Lisbon offsite" : "Launch crew", id, kind: "reply", author: { kind: "bot", slug: "chief" }, at: "2026-12-13T10:00:00.000Z", snippet: "the cheapest week" });
vi.mock("./useRoomSearch", () => ({
  useRoomMessageSearch: (text: string) => {
    roomQueries.push(text);
    return text === "" ? { status: "idle", query: "", results: [] } : roomAnswer;
  },
}));
vi.mock("./useMessageSearch", () => ({
  useMessageSearch: () => answer,
  useSearchBots: () => BOTS,
}));

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

function mount(query: string, options: SearchOverviewOptions = {}) {
  const seen: { current: SearchOverviewState | null } = { current: null };
  const Probe = (props: { readonly query: string }) => {
    seen.current = useSearchOverview(props.query, options);
    return null;
  };
  act(() => root?.unmount());
  root = createRoot(document.createElement("div"));
  act(() => root!.render(createElement(Probe, { query })));
  return { seen, rerender: (next: string) => act(() => root!.render(createElement(Probe, { query: next }))) };
}

describe("useSearchOverview", () => {
  it("lists the matching Bots, up to 5 message hits by default, and See all results", () => {
    answer = { environmentId: "env" as never, status: "ready", query: "inbox", results: ["a", "b", "c", "d", "e", "f"].map(result), error: null };
    const { seen } = mount("inbox");
    expect(seen.current?.bots.map((entry) => entry.slug)).toEqual(["inbox", "inbox-old"]);
    expect(seen.current?.messages.map((entry) => entry.key)).toEqual(["a", "b", "c", "d", "e"]);
    expect(seen.current).toMatchObject({ more: true, status: "ready", messageQuery: "inbox", seeAll: { to: "/bots/search", search: { q: "inbox" } } });
  });

  it("keeps the hits on screen in place when a late answer ranks a new one first", () => {
    answer = { environmentId: "env" as never, status: "ready", query: "zephyr", results: ["a", "b"].map(result), error: null };
    const { seen, rerender } = mount("zephyr", { messageLimit: 10 });
    expect(seen.current?.messages.map((entry) => entry.key)).toEqual(["a", "b"]);
    answer = { ...answer, results: ["c", "b", "a"].map(result) };
    rerender("zephyr");
    expect(seen.current?.messages.map((entry) => entry.key)).toEqual(["a", "b", "c"]);
  });

  it("leaves out hidden Bots for the sidebar (includeHidden: false), and every Bot for ⌘K (bots: false); the hits stay", () => {
    answer = { environmentId: "env" as never, status: "ready", query: "inbox", results: [result("a")], error: null };
    expect(mount("inbox", { includeHidden: false }).seen.current?.bots.map((entry) => entry.slug)).toEqual(["inbox"]);
    const palette = mount("inbox", { bots: false }).seen.current;
    expect(palette?.bots).toEqual([]);
    expect(palette?.messages.map((entry) => entry.key)).toEqual(["a"]);
  });

  it("has no Bots for a quoted query and nothing with nothing typed", () => {
    answer = { environmentId: "env" as never, status: "ready", query: "inbox", results: [result("a")], error: null };
    expect(mount('"inbox"').seen.current).toMatchObject({ messagesOnly: true, bots: [] });
    answer = { environmentId: "env" as never, status: "idle", query: "", results: [], error: null };
    expect(mount("").seen.current).toMatchObject({ bots: [], messages: [], seeAll: null });
  });

  it("lists the group chats the query names (name, then purpose); none for a quoted query or for ⌘K (bots: false)", () => {
    answer = { environmentId: "env" as never, status: "ready", query: "lisbon", results: [], error: null };
    expect(mount("Lisbon").seen.current?.rooms.map((room) => room.slug)).toEqual(["offsite"]);
    expect(mount("Off").seen.current?.rooms.map((room) => room.slug)).toEqual(["offsite"]);
    expect(mount("inbox").seen.current?.rooms.map((room) => room.slug)).toEqual(["launch"]);
    expect(mount('"Lisbon"').seen.current?.rooms).toEqual([]);
    expect(mount("Lisbon", { bots: false }).seen.current?.rooms).toEqual([]);
  });

  it("merges the group chats' message hits after the Bot-chat hits: 3 in the sidebar (more: See all), every one on the page, none for ⌘K", () => {
    answer = { environmentId: "env" as never, status: "ready", query: "cheapest", results: [result("a")], error: null };
    roomAnswer = { status: "ready", query: "cheapest", results: ["rm_4", "rm_3", "rm_2", "rm_1"].map((id) => roomHit(id)) };
    const sidebar = mount("cheapest", { includeHidden: false }).seen.current;
    expect(sidebar?.messages.map((entry) => entry.key)).toEqual(["a"]);
    expect(sidebar?.roomMessages.map((hit) => hit.id)).toEqual(["rm_4", "rm_3", "rm_2"]);
    expect(sidebar).toMatchObject({ more: true, roomMessageQuery: "cheapest", status: "ready" });
    expect(mount("cheapest", { messageLimit: Number.MAX_SAFE_INTEGER, roomMessageLimit: Number.MAX_SAFE_INTEGER }).seen.current?.roomMessages).toHaveLength(4);
    roomQueries.length = 0;
    expect(mount("cheapest", { bots: false, roomMessageLimit: 0 }).seen.current?.roomMessages).toEqual([]);
    expect(roomQueries.every((text) => text === ""), "⌘K never asks the launcher").toBe(true);
  });

  it("is still searching while the group chat search is out, and the Bot-chat hits show meanwhile", () => {
    answer = { environmentId: "env" as never, status: "ready", query: "cheapest", results: [result("a")], error: null };
    roomAnswer = { status: "loading", query: "cheapest", results: [] };
    expect(mount("cheapest").seen.current).toMatchObject({ status: "loading", roomMessages: [] });
    expect(mount("cheapest").seen.current?.messages.map((entry) => entry.key)).toEqual(["a"]);
  });
});
