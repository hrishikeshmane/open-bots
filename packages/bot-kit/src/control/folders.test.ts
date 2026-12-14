import { describe, it } from "vite-plus/test";

import { checkDecodeCase, type DecodeCase, without } from "./decode.fixtures.ts";

const removal = { sessions: 1, removed: 2, providerLogs: 0, codexSessions: 0, bytes: 10, kept: [] };
const entry = { botId: "scout", folder: true, state: { slug: "scout" }, problem: null, revision: "r1" };
const listing = { root: "/bots", roots: ["/bots"], taken: ["scout"], bots: [entry], destinationSalt: "ab" };
const info = { exists: true, bot: true, createdHere: false, entries: 3, bytes: 40, checkouts: [], unreadable: [], truncated: false, transcripts: { sessions: 0, files: 0, providerLogs: 0, bytes: 0, kept: [] } };
const file = { name: "a.png", path: "inbox/a.png", size: 4, modifiedAt: "2026-12-14T00:00:00.000Z", mime: "image/png" };
const page = { id: "p-1", title: "Plan", threadId: "t-1", updatedAt: null, versions: 2 };

const cases: ReadonlyArray<DecodeCase> = [
  { route: "GET /v1/bots", run: (c) => c.listBots(), good: listing, bad: [without(listing, "taken"), { ...listing, bots: [{ ...entry, folder: "yes" }] }, { ...listing, bots: [without(entry, "revision")] }, { ...listing, destinationSalt: 1 }] },
  { route: "DELETE /v1/bots/:bot/state", run: (c) => c.removeBotState("scout"), good: { deleted: true }, bad: [{}, { deleted: "true" }] },
  { route: "POST /v1/bots/:bot/folder", run: (c) => c.createBotFolder("scout"), good: { created: true, path: "/bots/scout", leftovers: removal }, bad: [{ created: false, path: "/bots/scout" }, { created: true }, { created: true, path: "/b", leftovers: without(removal, "kept") }] },
  { route: "GET /v1/bots/:bot/folder", run: (c) => c.botFolder("scout"), good: info, bad: [without(info, "checkouts"), { ...info, entries: "3" }, { ...info, transcripts: { sessions: 0 } }, { ...info, unreadable: null }] },
  { route: "DELETE /v1/bots/:bot/folder", run: (c) => c.removeBotFolder("scout"), good: { deleted: true, transcripts: removal }, bad: [{ transcripts: removal }, { deleted: true, transcripts: { ...removal, bytes: "10" } }] },
  { route: "POST /v1/bots/:bot/chats/capture", run: (c) => c.captureBotChats("scout"), good: { threads: 3 }, bad: [{}, { threads: [] }] },
  { route: "POST …/chats/:thread/claude-session", run: (c) => c.repairClaudeSession("scout", "t-1"), good: { repaired: ["s-1"], restarted: "none" }, bad: [{ repaired: ["s-1"] }, { repaired: "s-1", restarted: "none" }] },
  { route: "DELETE /v1/bots/:bot/chats/:thread", run: (c) => c.deleteBotChat("scout", "t-1"), good: { deleted: true, transcripts: removal }, bad: [{ deleted: true }, { deleted: 1, transcripts: removal }] },
  { route: "GET /v1/bots/:bot/spec", run: (c) => c.botSpec("scout"), good: { contents: "{}" }, bad: [{}, { contents: {} }] },
  { route: "GET /v1/bots/:bot/memory", run: (c) => c.memoryFiles("scout"), good: { files: [{ path: "MEMORY.md", size: 3 }] }, bad: [{ files: [{ path: "MEMORY.md" }] }, { files: null }] },
  { route: "GET /v1/bots/:bot/memory/<path>", run: (c) => c.memoryFile("scout", "MEMORY.md"), good: { path: "MEMORY.md", contents: "hi", size: 2, revision: "r" }, bad: [{ path: "MEMORY.md", contents: "hi", size: 2 }, { path: "MEMORY.md", contents: 2, size: 2, revision: "r" }] },
  { route: "PUT /v1/bots/:bot/memory/<path>", run: (c) => c.putMemoryFile("scout", "MEMORY.md", "hi"), good: { path: "MEMORY.md", size: 2, revision: "r" }, bad: [{ path: "MEMORY.md", size: 2 }, { path: "MEMORY.md", size: "2", revision: "r" }] },
  { route: "PUT /v1/bots/:bot/files/inbox/:name", run: (c) => c.uploadFile("scout", "a.png", new Uint8Array([1])), good: file, bad: [without(file, "mime"), { ...file, size: null }] },
  { route: "GET /v1/bots/:bot/files/inbox", run: (c) => c.listFiles("scout", "inbox"), good: { files: [file], truncated: false }, bad: [{ truncated: false }, { files: [without(file, "path")] }, { files: [], truncated: "no" }] },
  { route: "GET /v1/bots/:bot/files/<path>", run: (c) => c.downloadFile("scout", "inbox/a.png"), good: new Uint8Array([1, 2]), bad: [{ bytes: [1, 2] }] },
  { route: "GET /v1/bots/:bot/pages", run: (c) => c.pages.list("scout"), good: { pages: [page] }, bad: [{}, { pages: [without(page, "threadId")] }, { pages: [{ ...page, versions: "2" }] }] },
  { route: "DELETE /v1/bots/:bot/files/inbox/:name", run: (c) => c.removeUpload("scout", "a.png"), good: { removed: "inbox/a.png" }, bad: [{}, { removed: true }] },
];

describe("Bots on disk: every answer decoded", () => {
  for (const c of cases) it(c.route, () => checkDecodeCase(c));
});
