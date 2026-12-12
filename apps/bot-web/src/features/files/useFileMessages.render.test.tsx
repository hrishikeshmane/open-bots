// @vitest-environment jsdom
/**
 * "Open in chat" across a Bot's chats (wave 4 C): the Library's and the Bot panel's links resolve a
 * file to the newest reply that links it in the home chat OR a side chat, landing on that chat
 * (`/bots/<slug>/chats/<segment>#message=<id>`); side chats are read once each (cached by their run
 * stamp), never while a reply streams, never past the cap, and not at all while nothing asks; and
 * a row's link carries its chat and closes the panel's sheet before it navigates.
 */
import type { BotChat } from "@open-bots/bot-kit/bots";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Reply = { id: string; text: string; streaming: boolean; position: number; at: string | null };
let homeItems: Array<Record<string, unknown>> = [];
let listed: { chats: Array<BotChat>; archived: Array<BotChat> } = { chats: [], archived: [] };
let replies: Record<string, Array<Reply>> = {};
const reads: Array<string> = [];
const pushed: Array<string> = [];

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => ({ items: homeItems }) }));
vi.mock("../../connection/client", () => ({ t3: { thread: { chatOutlineAtom: () => "outline" }, bots: { threadReplies: "threadReplies" } } }));
vi.mock("../../lib/bots", () => ({ useBotChats: (slug: string | null) => (slug === null ? { chats: [], archived: [] } : listed) }));
vi.mock("../../lib/commands", () => ({
  runCommand: async (_command: unknown, input: { threadId: string }) => {
    reads.push(input.threadId);
    const found = replies[input.threadId];
    return found ? { ok: true, value: found } : { ok: false, error: "gone" };
  },
}));
vi.mock("../../lib/files", () => ({ removeUpload: async () => null }));
// The server's connection: up unless a test says otherwise (a cold page load paints from the kept shell first).
let connectionReady = true;
vi.mock("../../connection/hooks", () => ({ useConnectionState: () => ({ ready: connectionReady }) }));
vi.mock("../../connection/control", () => ({ isPhoneCredential: () => false }));
vi.mock("./viewer", () => ({ downloadFile: async () => undefined, previewBotFile: () => undefined }));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ history: { push: (href: string) => pushed.push(href) } }) }));

const { useFileMessages, MAX_SIDE_CHAT_READS } = await import("./useFileMessages");
const { FileRows } = await import("./FileRows");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (minute: number) => `2026-10-21T10:${String(minute).padStart(2, "0")}:00.000Z`;
const homeReply = (id: string, text: string, minute: number, position: number) => ({ kind: "assistant", messageId: id, text, streaming: false, position, completedAt: at(minute), updatedAt: at(minute), startedAt: at(minute) });
const side = (threadId: string, minute: number, overrides: Partial<BotChat["thread"]> = {}): BotChat =>
  ({
    threadId,
    title: threadId,
    home: false,
    archived: false,
    routineId: null,
    handoffId: null,
    activityAt: at(minute),
    thread: { id: threadId, latestRunId: `run-${threadId}`, activeRunId: null, latestUserMessageAt: at(minute), lastMessage: { role: "assistant", text: "…" }, ...overrides },
  }) as unknown as BotChat;
const reply = (id: string, text: string, minute: number, position = 1): Reply => ({ id, text, streaming: false, position, at: at(minute) });

let root: Root | null = null;
let host: HTMLDivElement;
let seen: ReadonlyMap<string, { messageId: string; threadId: string | null; href: string }> = new Map();
let environment = 0;
let environmentId = "env-0";

function Probe(props: { enabled: boolean }) {
  seen = useFileMessages({ slug: "chief", environmentId, homeThread: { id: "home" }, projectId: "p", workspaceRoot: "/w", name: "Chief", role: null, description: null, shape: null, color: null, model: null } as never, { enabled: props.enabled });
  return null;
}
const render = async (enabled = true) => {
  await act(async () => {
    root ??= createRoot(host);
    root.render(createElement(Probe, { enabled }));
  });
  // The reads run one at a time on a queue.
  for (let tick = 0; tick < 20; tick += 1) await act(async () => await Promise.resolve());
};

beforeEach(() => {
  environment += 1;
  environmentId = `env-${environment}`;
  homeItems = [];
  listed = { chats: [], archived: [] };
  replies = {};
  reads.length = 0;
  pushed.length = 0;
  connectionReady = true;
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe("useFileMessages", () => {
  it("links each file to the newest reply across the home chat and side chats, on the right chat", async () => {
    homeItems = [homeReply("h1", "[S](out/summary.md) and [C](out/chart.png)", 1, 1), homeReply("h2", "[S](out/summary.md)", 4, 2)];
    listed = { chats: [side("side-a", 9), side("thread:abc", 6)], archived: [side("old", 2)] };
    replies = { "side-a": [reply("a1", "[S](out/summary.md)", 8)], "thread:abc": [reply("x1", "[C](out/chart.png)", 6)], old: [reply("o1", "[A](out/archived.md)", 2)] };
    await render();
    expect(seen.get("out/summary.md")).toEqual({ messageId: "a1", threadId: "side-a", href: "/bots/chief/chats/side-a#message=a1" });
    // A server-made id spells its chat cleanly (bot-kit chatPathSegment), as the Chats list links it.
    expect(seen.get("out/chart.png")).toEqual({ messageId: "x1", threadId: "thread:abc", href: "/bots/chief/chats/~abc#message=x1" });
    expect(seen.get("out/archived.md")?.threadId).toBe("old");
    expect(reads.toSorted()).toEqual(["old", "side-a", "thread:abc"]);
  });

  it("reads no side chat before the server's connection is up, then reads it once it is (a cold load from the kept shell)", async () => {
    listed = { chats: [side("side-a", 3)], archived: [] };
    replies = { "side-a": [reply("a1", "[S](out/s.md)", 3)] };
    connectionReady = false;
    await render();
    expect(reads).toEqual([]);
    expect(seen.get("out/s.md")).toBeUndefined();
    connectionReady = true;
    await render();
    expect(reads).toEqual(["side-a"]);
    expect(seen.get("out/s.md")?.threadId).toBe("side-a");
  });

  it("keeps the home chat's link on a tie, and the home chat's own path", async () => {
    homeItems = [homeReply("h1", "[S](out/s.md)", 5, 1)];
    listed = { chats: [side("side-a", 5)], archived: [] };
    replies = { "side-a": [reply("a1", "[S](out/s.md)", 5)] };
    await render();
    expect(seen.get("out/s.md")).toEqual({ messageId: "h1", threadId: null, href: "/bots/chief#message=h1" });
  });

  it("reads each side chat once (cached by its run stamp), again only after it ran again", async () => {
    listed = { chats: [side("side-a", 3)], archived: [] };
    replies = { "side-a": [reply("a1", "[S](out/s.md)", 3)] };
    await render();
    await render();
    expect(reads).toEqual(["side-a"]);
    // It ran again: a new reply now links the file.
    listed = { chats: [side("side-a", 7, { latestRunId: "run-2", latestUserMessageAt: at(7) })], archived: [] };
    replies = { "side-a": [reply("a1", "[S](out/s.md)", 3), reply("a2", "[S](out/s.md)", 7, 2)] };
    await render();
    expect(reads).toEqual(["side-a", "side-a"]);
    expect(seen.get("out/s.md")?.messageId).toBe("a2");
  });

  it("never reads a chat while a reply streams, one that never ran, or past the cap", async () => {
    const many = Array.from({ length: MAX_SIDE_CHAT_READS + 3 }, (_, index) => side(`s${String(index).padStart(2, "0")}`, 30 - index));
    listed = { chats: [side("running", 50, { activeRunId: "live" }), side("empty", 49, { latestRunId: null, lastMessage: null }), ...many], archived: [] };
    await render();
    expect(reads).not.toContain("running");
    expect(reads).not.toContain("empty");
    // The newest MAX_SIDE_CHAT_READS that ran (the running one counts towards the cap, read once it ends).
    expect(reads.length).toBe(MAX_SIDE_CHAT_READS - 1);
    expect(reads).toEqual(many.slice(0, MAX_SIDE_CHAT_READS - 1).map((chat) => chat.threadId));
  });

  it("a gone message or chat links nothing: the file falls back to the reply that still links it", async () => {
    homeItems = [homeReply("h1", "[S](out/s.md)", 1, 1)];
    listed = { chats: [side("side-a", 8)], archived: [] };
    replies = { "side-a": [reply("a1", "[S](out/s.md) [O](out/only.md)", 8)] };
    await render();
    expect(seen.get("out/s.md")?.threadId).toBe("side-a");
    // The side chat was deleted: it isn't listed any more.
    listed = { chats: [], archived: [] };
    await render();
    expect(seen.get("out/s.md")).toEqual({ messageId: "h1", threadId: null, href: "/bots/chief#message=h1" });
    expect(seen.has("out/only.md")).toBe(false);
  });

  it("reads no side chat while nothing asks (no made file yet)", async () => {
    listed = { chats: [side("side-a", 3)], archived: [] };
    replies = { "side-a": [reply("a1", "[S](out/s.md)", 3)] };
    await render(false);
    expect(reads).toEqual([]);
    expect(seen.size).toBe(0);
  });
});

describe("a file row's Open in chat", () => {
  const file = { path: "out/s.md", name: "s.md", size: 10, mime: "text/markdown", modifiedAt: at(1) };
  it("names its chat, and closes the panel's sheet before it opens it", () => {
    let closed = 0;
    root = createRoot(host);
    const messages = new Map([["out/s.md", { messageId: "a1", threadId: "side-a", href: "/bots/chief/chats/side-a#message=a1" }]]);
    act(() => root!.render(createElement(FileRows, { slug: "chief", area: "out", files: [file], label: "Files", messages, onOpenChat: () => (closed += 1) })));
    const link = host.querySelector<HTMLAnchorElement>('[data-testid="file-row-chat"]')!;
    expect(link.getAttribute("href")).toBe("/bots/chief/chats/side-a#message=a1");
    expect(link.dataset.threadId).toBe("side-a");
    expect(link.getAttribute("aria-label")).toBe("Open in chat");
    act(() => void link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })));
    expect(closed).toBe(1);
    expect(pushed).toEqual(["/bots/chief/chats/side-a#message=a1"]);
  });

  it("a home chat link says so, and a file no reply links has none", () => {
    root = createRoot(host);
    const messages = new Map([["out/s.md", { messageId: "h1", threadId: null, href: "/bots/chief#message=h1" }]]);
    act(() => root!.render(createElement(FileRows, { slug: "chief", area: "out", files: [file, { ...file, path: "out/t.md", name: "t.md" }], label: "Files", messages })));
    const links = host.querySelectorAll<HTMLAnchorElement>('[data-testid="file-row-chat"]');
    expect(links.length).toBe(1);
    expect(links[0]!.dataset.threadId).toBe("home");
  });
});
