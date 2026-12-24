import { describe, expect, it } from "vite-plus/test";

import { makeControlClient, memoryApiMissing, MISSING_MEMORY_FILE, normalizeBotsProviderInfo, normalizeControlHealth, roomAsShown, visibleRuleBytes } from "./index.ts";

function fakeFetch(respond: (url: string, init: RequestInit) => Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return respond(url, init);
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("control client", () => {
  it("event routines: typed routes with the routine id encoded", async () => {
    const { calls, fetch } = fakeFetch(() => json(200, { deliveries: [] }));
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    await client.events.sources();
    await client.events.list("scout");
    await client.events.save("scout", { title: "T", prompt: "P", enabled: true, model: { instanceId: "fake", model: "default" }, appId: "app_1", filter: { app: "github", repo: "o/r", kind: "issue", label: null } });
    await client.events.remove("scout", "scheduled-task:a1");
    await client.events.deliveries("scout", "scheduled-task:a1");
    await client.events.delivery("scout", "scheduled-task:a1", "d-1");
    expect(calls.map((call) => `${call.init.method} ${call.url.replace("http://127.0.0.1:4779", "")}`)).toEqual([
      "GET /v1/events/sources",
      "GET /v1/bots/scout/events",
      "PUT /v1/bots/scout/events",
      "DELETE /v1/bots/scout/events/scheduled-task%3Aa1",
      "GET /v1/bots/scout/events/scheduled-task%3Aa1/deliveries",
      "GET /v1/bots/scout/events/scheduled-task%3Aa1/deliveries/d-1",
    ]);
  });

  it("sends the bearer token and JSON bodies", async () => {
    const { calls, fetch } = fakeFetch(() => json(200, { managedAskRules: ["mcp__connectors__*"] }));
    const client = makeControlClient({ url: "http://127.0.0.1:4779/", token: "tok", fetch });
    const result = await client.setConnectorAskRules(["mcp__connectors__*"]);
    expect(result.ok && result.value.managedAskRules).toEqual(["mcp__connectors__*"]);
    expect(calls[0]?.url).toBe("http://127.0.0.1:4779/v1/bots-provider/ask-rules");
    expect(calls[0]?.init.method).toBe("PUT");
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(calls[0]?.init.body).toBe(JSON.stringify({ rules: ["mcp__connectors__*"] }));
  });

  it("encodes path segments and returns bytes for bundle files", async () => {
    const { calls, fetch } = fakeFetch(() => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "application/octet-stream" } }));
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    const result = await client.getBundleFile("chief", "a/../b");
    expect(calls[0]?.url).toBe("http://127.0.0.1:4779/v1/connectors/chief/bundle/a%2F..%2Fb");
    expect(result.ok && [...(result.value as Uint8Array)]).toEqual([1, 2, 3]);
  });

  it("hands a draft's edit to the launcher before its Allow, and drops it", async () => {
    const { calls, fetch } = fakeFetch((_url, init) => json(200, init.method === "POST" ? { expiresAt: "2026-10-21T12:02:00.000Z", fields: ["body"] } : { deleted: true }));
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    const edit = { tool: "gmail_users_messages_send", input: { to: "a@example.com", body: "Hi" }, fields: { body: "Hello" } };
    const handed = await client.handOverDraftEdit("chief", edit);
    expect(handed.ok && handed.value.fields).toEqual(["body"]);
    expect(calls[0]?.url).toBe("http://127.0.0.1:4779/v1/connectors/chief/edits");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.body).toBe(JSON.stringify(edit));
    const dropped = await client.dropDraftEdit("chief", { tool: edit.tool, input: edit.input });
    expect(dropped.ok && dropped.value.deleted).toBe(true);
    expect(calls[1]?.init.method).toBe("DELETE");
  });

  it("uploads, lists, downloads and removes a Bot's files", async () => {
    const entry = { name: "a b.pdf", path: "inbox/a b.pdf", size: 3, modifiedAt: "2026-10-16T10:00:00.000Z", mime: "application/pdf" };
    const { calls, fetch } = fakeFetch((url, init) =>
      init.method === "GET" && url.includes("/files/out/")
        ? new Response(new Uint8Array([37, 80, 68]), { headers: { "content-type": "application/octet-stream", "x-openbots-mime": "application/pdf" } })
        : json(200, init.method === "PUT" ? entry : init.method === "DELETE" ? { removed: "inbox/a b.pdf" } : { files: [entry] }),
    );
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    expect(await client.uploadFile("chief", "a b.pdf", new Uint8Array([1, 2, 3]))).toEqual({ ok: true, value: entry, etag: null });
    await client.uploadFile("chief", "..", new Uint8Array([1]));
    await client.uploadFile("chief", "x/y\\z.txt", new Uint8Array([1]));
    expect(await client.listFiles("chief", "out")).toEqual({ ok: true, value: { files: [entry] }, etag: null });
    await client.listFiles("chief", "out", { paths: ["out/q3/r 1.pdf", "out/a&b.md"] });
    const download = await client.downloadFile("chief", "out/q3/r 1.pdf");
    expect(download.ok && download.mime).toBe("application/pdf");
    expect(download.ok && [...download.value]).toEqual([37, 80, 68]);
    await client.removeUpload("chief", "a b.pdf");
    expect(calls.map((call) => [call.init.method, call.url.replace("http://127.0.0.1:4779", "")])).toEqual([
      ["PUT", "/v1/bots/chief/files/inbox/a%20b.pdf"],
      ["PUT", "/v1/bots/chief/files/inbox/file"],
      ["PUT", "/v1/bots/chief/files/inbox/x-y-z.txt"],
      ["GET", "/v1/bots/chief/files/out"],
      ["GET", "/v1/bots/chief/files/out?path=out%2Fq3%2Fr%201.pdf&path=out%2Fa%26b.md"],
      ["GET", "/v1/bots/chief/files/out/q3/r%201.pdf"],
      ["DELETE", "/v1/bots/chief/files/inbox/a%20b.pdf"],
    ]);
    expect((calls[0]?.init.headers as Record<string, string>)["content-type"]).toBe("application/octet-stream");
    expect([...(calls[0]?.init.body as Uint8Array)]).toEqual([1, 2, 3]);
  });

  it("lists a Bot's Pages and turns a view link into a launcher URL, never another host's", async () => {
    const page = { id: "t1-00000000-0000-4000-8000-000000000000-html", title: "Sales", threadId: "t1", updatedAt: null, versions: 2 };
    let answer: unknown = { path: "/v1/page-view/obp_x" };
    const { calls, fetch } = fakeFetch((_url, init) => json(200, init.method === "GET" ? { pages: [page] } : answer));
    const client = makeControlClient({ url: "http://127.0.0.1:4779/", token: "tok", fetch });
    expect(await client.pages.list("chief")).toEqual({ ok: true, value: { pages: [page] }, etag: null });
    expect(await client.pages.viewUrl("chief", page.id)).toEqual({ ok: true, value: "http://127.0.0.1:4779/v1/page-view/obp_x" });
    answer = { path: "//evil.example/v1/page-view/x" };
    expect((await client.pages.viewUrl("chief", page.id)).ok).toBe(false);
    expect(calls.map((call) => [call.init.method, call.url])).toEqual([
      ["GET", "http://127.0.0.1:4779/v1/bots/chief/pages"],
      ["POST", `http://127.0.0.1:4779/v1/bots/chief/pages/${page.id}/view`],
      ["POST", `http://127.0.0.1:4779/v1/bots/chief/pages/${page.id}/view`],
    ]);
  });

  it("lists Bots and reads, writes and removes their state and folders", async () => {
    const listing = { root: "/state/projects", roots: ["/state/projects"], taken: ["chief", "notes"], bots: [{ botId: "chief", folder: true, state: null, problem: null, revision: null }] };
    const { calls, fetch } = fakeFetch((url) =>
      url.endsWith("/state") ? new Response("{}", { headers: { "content-type": "application/json", etag: '"sha256-r2"' } }) : json(200, url.endsWith("/v1/bots") ? listing : { deleted: true }),
    );
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    expect(await client.listBots()).toEqual({ ok: true, value: listing, etag: null });
    expect(await client.botState("chief")).toEqual({ ok: true, value: {}, etag: '"sha256-r2"' });
    await client.putBotState("chief", { slug: "chief" });
    await client.putBotState("chief", { slug: "chief" }, { ifMatch: "sha256-r1" });
    await client.putBotState("chief", { slug: "chief" }, { create: true });
    await client.removeBotState("chief");
    await client.createBotFolder("chief");
    await client.botFolder("chief");
    expect(await client.removeBotFolder("a/../b")).toEqual({ ok: true, value: { deleted: true }, etag: null });
    expect(calls.map((call) => [call.init.method, call.url.replace("http://127.0.0.1:4779", "")])).toEqual([
      ["GET", "/v1/bots"],
      ["GET", "/v1/bots/chief/state"],
      ["PUT", "/v1/bots/chief/state"],
      ["PUT", "/v1/bots/chief/state"],
      ["PUT", "/v1/bots/chief/state"],
      ["DELETE", "/v1/bots/chief/state"],
      ["POST", "/v1/bots/chief/folder"],
      ["GET", "/v1/bots/chief/folder"],
      ["DELETE", "/v1/bots/a%2F..%2Fb/folder"],
    ]);
    const headers = (index: number) => calls[index]?.init.headers as Record<string, string>;
    expect(calls[2]?.init.body).toBe(JSON.stringify({ slug: "chief" }));
    expect(headers(2)["content-type"]).toBe("application/json");
    expect(headers(2)["if-match"]).toBeUndefined();
    expect(headers(3)["if-match"]).toBe('"sha256-r1"');
    expect(headers(4)["if-none-match"]).toBe("*");
    expect(calls.every((call) => (call.init.headers as Record<string, string>).authorization === "Bearer tok")).toBe(true);
    expect(calls.filter((call) => call.init.method !== "PUT" && call.init.method !== "POST").every((call) => call.init.body === undefined)).toBe(true);
  });

  it("reads and writes memory files by path, with If-Match on the revision", async () => {
    const { calls, fetch } = fakeFetch((_url, init) =>
      init.method === "PUT" ? json(200, { path: "memory/q4.md", size: 3, revision: "sha256-new" }) : json(200, { path: "memory/q4.md", contents: "- a", size: 3, revision: "sha256-old" }),
    );
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    const read = await client.memoryFile("chief", "memory/q4.md");
    expect(read.ok && read.value.revision).toBe("sha256-old");
    expect(calls[0]?.url).toBe("http://127.0.0.1:4779/v1/bots/chief/memory/memory/q4.md");
    await client.putMemoryFile("chief", "memory/q4.md", "- b", { ifMatch: "sha256-old" });
    expect(calls[1]?.init.method).toBe("PUT");
    expect((calls[1]?.init.headers as Record<string, string>)["if-match"]).toBe('"sha256-old"');
    expect(calls[1]?.init.body).toBe(JSON.stringify({ contents: "- b" }));
    await client.putMemoryFile("chief", "memory/new note.md", "x");
    expect(calls[2]?.url).toBe("http://127.0.0.1:4779/v1/bots/chief/memory/memory/new%20note.md");
    expect((calls[2]?.init.headers as Record<string, string>)["if-match"]).toBeUndefined();
  });

  it("tells a missing memory file from a launcher without the memory API", async () => {
    const answer = (error: string) => makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch: fakeFetch(() => json(404, { error })).fetch }).memoryFile("chief", "MEMORY.md");
    const missing = await answer(MISSING_MEMORY_FILE);
    const older = await answer("not found");
    expect(!missing.ok && memoryApiMissing(missing)).toBe(false);
    expect(!older.ok && memoryApiMissing(older)).toBe(true);
  });

  it("reads the handoff settings with the ledger's warning, null from an older launcher (QA v0.5)", async () => {
    const view = (body: unknown) => makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch: fakeFetch(() => json(200, body)).fetch }).handoffs.settingsView();
    const warned = await view({ settings: { paused: false }, ledgerWarning: "Handoffs have used 40,000 chats" });
    expect(warned.ok && warned.value.ledgerWarning).toBe("Handoffs have used 40,000 chats");
    const older = await view({ settings: { paused: true } });
    expect(older.ok && [older.value.ledgerWarning, older.value.settings.paused]).toEqual([null, true]);
  });

  it("passes a missing state through as a 404 failure", async () => {
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch: fakeFetch(() => json(404, { error: "not found" })).fetch });
    expect(await client.botState("ghost")).toEqual({ ok: false, status: 404, error: "not found" });
  });

  it("turns HTTP errors and an unreachable launcher into readable failures", async () => {
    const denied = makeControlClient({ url: "http://127.0.0.1:4779", token: "bad", fetch: fakeFetch(() => json(401, { error: "missing or wrong bearer token" })).fetch });
    expect(await denied.health()).toEqual({ ok: false, status: 401, error: "missing or wrong bearer token" });
    const down = makeControlClient({
      url: "http://127.0.0.1:4779",
      token: "t",
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof globalThis.fetch,
    });
    const result = await down.health();
    expect(result.ok).toBe(false);
    expect(!result.ok && result.status).toBe(0);
  });

  it("words a refusal that brings no words of its own without the method or the route", async () => {
    const page = (status: number) => makeControlClient({ url: "http://127.0.0.1:4779", token: "t", fetch: fakeFetch(() => new Response("<html>Bad gateway</html>", { status, headers: { "content-type": "text/html" } })).fetch });
    const gateway = await page(502).putBotState("chief", "{}");
    expect(gateway).toEqual({ ok: false, status: 502, error: "Your computer answered with an error (502). Try again in a moment." });
    const refused = await page(404).botState("chief");
    expect(!refused.ok && refused.error).toBe("Your computer refused this (404). Reload the page, then try again.");
    for (const result of [gateway, refused]) expect(!result.ok && result.error).not.toMatch(/\/v1\/|GET|PUT/);
  });
});

describe("normalizeControlHealth", () => {
  const today = { ok: true, api: 1, launcher: "0.6.0", t3Version: "0.1.15", dev: false, t3StartedAt: "2026-12-13T08:00:00.000Z", stopping: null, disk: null };

  it("keeps a launcher's answer as it is", () => {
    expect(normalizeControlHealth(today)).toEqual(today);
    const stopping = { ...today, stopping: { for: "restart", at: "2026-12-13T09:00:00.000Z" } };
    expect(normalizeControlHealth(stopping)).toEqual(stopping);
  });

  it("reads a field of the wrong type as absent, and an answer that is not an object as nothing known", () => {
    expect(normalizeControlHealth({ api: "1", launcher: 6, t3Version: 15, dev: "yes", t3StartedAt: "soon", stopping: "restart" })).toEqual({
      ok: true,
      api: 0,
      launcher: "",
      t3Version: null,
      dev: false,
      t3StartedAt: null,
      stopping: null,
      disk: null,
    });
    expect(normalizeControlHealth({ ...today, stopping: { for: "nap", at: "2026-12-13T09:00:00.000Z" } }).stopping).toBeNull();
    expect(normalizeControlHealth({ ...today, stopping: { for: "stop" } }).stopping).toBeNull();
    for (const raw of [null, "ok", [today], 7]) expect(normalizeControlHealth(raw)).toEqual({ ok: true, api: 0, launcher: "", t3Version: null, dev: false, t3StartedAt: null, stopping: null, disk: null });
  });

  it("keeps the disk's state as the launcher says it, and anything else (or an older launcher's nothing) as no word", () => {
    for (const disk of ["full", "almost-full"] as const) expect(normalizeControlHealth({ ...today, disk }).disk).toBe(disk);
    for (const disk of ["FULL", true, 0, { full: true }, undefined]) expect(normalizeControlHealth({ ...today, disk }).disk).toBeNull();
  });

  it("is what the client's health() answers", async () => {
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch: fakeFetch(() => json(200, { ...today, stopping: { for: 1 } })).fetch });
    const result = await client.health();
    expect(result.ok && result.value).toEqual(today);
  });
});

describe("normalizeBotsProviderInfo", () => {
  it("fills every list an older launcher does not send, and the sandbox requirement from the options", () => {
    const info = normalizeBotsProviderInfo({
      instanceId: "claude-bots",
      configDir: "/s/claude-bots",
      options: { version: 1, sandbox: "optional", userMcpServers: ["weather", 5] },
      sandbox: { available: false, missing: ["bwrap"] },
      mcpServers: { allowed: ["t3-code", "connectors"], denied: ["agent-mcp"] },
    });
    expect(info.options).toEqual({ version: 1, sandbox: "optional", userMcpServers: ["weather"], unsandboxedConnectors: false });
    expect(info.sandbox).toEqual({ available: false, missing: ["bwrap"], required: false, reported: true, toolsBin: null, warnings: [], fix: null, timedOut: false });
    expect(info.providerEnvironment).toEqual([]);
    expect(info.mcpServers).toMatchObject({ configuredElsewhere: [], widening: [], unexpected: [], unsafeNames: [], pinnedUrls: [], auditedAt: null });
    // No policy from an older launcher: derived, fail closed without the sandbox.
    expect(info.connectors).toMatchObject({ nonReadAllowed: false, sandboxed: false, unsandboxedOptIn: false, available: false, required: false });
    expect(info.connectorRules).toEqual({ bots: [], ask: [], allow: [], suspended: [], mismatched: [], aboveCap: [] });
    expect(info.problems).toEqual([]);
    expect(info.droppedSettings).toEqual([]);
    expect(info.unvalidatedSettingsKeys).toEqual([]);
  });

  it("keeps well-formed audit entries and drops malformed ones", () => {
    const info = normalizeBotsProviderInfo({
      mcpServers: {
        configuredElsewhere: [{ file: "/h/.mcp.json", scope: "ancestor", servers: ["home-mcp", "connectors"], allowedNames: ["connectors"] }, "junk"],
        widening: [{ file: "/h/.mcp.json", keys: ["shadowsAllowed"], names: ["connectors"] }, { file: "/b/.claude/settings.json", keys: ["enableAllProjectMcpServers"] }],
        unexpected: [{ name: "home-mcp", session: "p/s.jsonl", signals: ["tools"], at: "t" }, { session: "no name" }],
        unsafeNames: ["a__b"],
        auditedAt: "2026-10-14T10:00:00.000Z",
      },
      droppedSettings: [{ key: "statusLine", expected: "an object with a string command", at: "t" }, null],
      problems: ["settings.json statusLine dropped permanently", 3],
      setAside: [{ file: "~/s/settings.json.cut-x", at: null }, { file: "" }, { at: "t" }, "junk"],
    });
    expect(info.setAside).toEqual([{ file: "~/s/settings.json.cut-x", at: null }]);
    expect(info.mcpServers.configuredElsewhere).toEqual([
      { file: "/h/.mcp.json", scope: "ancestor", servers: ["home-mcp", "connectors"], allowedNames: ["connectors"] },
    ]);
    expect(info.mcpServers.widening[1]).toEqual({ file: "/b/.claude/settings.json", keys: ["enableAllProjectMcpServers"] });
    expect(info.mcpServers.unexpected).toEqual([{ name: "home-mcp", session: "p/s.jsonl", signals: ["tools"], at: "t" }]);
    expect(info.droppedSettings).toEqual([{ key: "statusLine", expected: "an object with a string command", at: "t" }]);
    expect(info.problems).toEqual(["settings.json statusLine dropped permanently"]);
    expect(normalizeBotsProviderInfo(null).sandbox.required).toBe(true);
  });

  it("says whether the T3 guard is open (Bots' routines, helpers and Pages); an older launcher has none", () => {
    expect(normalizeBotsProviderInfo({ t3Guard: "ok" }).t3Guard).toBe("ok");
    expect(normalizeBotsProviderInfo({ t3Guard: "missing", t3GuardProblem: "probe failed" }).t3Guard).toBe("missing");
    expect(normalizeBotsProviderInfo({}).t3Guard).toBe("missing");
    expect(normalizeBotsProviderInfo({ t3Guard: true }).t3Guard).toBe("missing");
  });

  it("normalizes where T3's text generation runs (an older launcher: all unknown)", () => {
    expect(normalizeBotsProviderInfo({}).textGeneration).toEqual({ instanceId: null, model: null, botsInstance: null, pinned: false, projectOverrides: [], warning: null, reason: null });
    const info = normalizeBotsProviderInfo({
      textGeneration: { instanceId: "codex", model: "gpt-6-luna", botsInstance: false, pinned: false, projectOverrides: [{ projectId: "p1", instanceId: "codex" }, { projectId: 2 }], warning: "on codex", reason: "unhardened" },
    });
    expect(info.textGeneration).toEqual({ instanceId: "codex", model: "gpt-6-luna", botsInstance: false, pinned: false, projectOverrides: [{ projectId: "p1", instanceId: "codex" }], warning: "on codex", reason: "unhardened" });
    expect(normalizeBotsProviderInfo({ textGeneration: { warning: "w", reason: "nonsense" } }).textGeneration?.reason).toBeNull();
  });

  it("normalizes the models that resolve on the host (an older launcher, or an empty list: unrestricted)", () => {
    expect(normalizeBotsProviderInfo({}).models).toEqual({ restricted: false, available: [], source: null, hostHaiku: null });
    expect(normalizeBotsProviderInfo({ models: { restricted: true, available: [] } }).models).toEqual({ restricted: false, available: [], source: null, hostHaiku: null });
    expect(normalizeBotsProviderInfo({ models: { restricted: true, available: ["claude-haiku-4-5", 3, "claude-haiku-5-5"], source: "modelOverrides", hostHaiku: "claude-haiku-5-5" } }).models).toEqual({
      restricted: true,
      available: ["claude-haiku-4-5", "claude-haiku-5-5"],
      source: "modelOverrides",
      hostHaiku: "claude-haiku-5-5",
    });
    // The host's Haiku only as a listed slug.
    expect(normalizeBotsProviderInfo({ models: { restricted: true, available: ["claude-haiku-4-5"], hostHaiku: "claude-haiku-5-5" } }).models?.hostHaiku).toBeNull();
  });

  it("normalizes the Bots' browser (an older launcher: allowed, T3's setting unknown)", () => {
    expect(normalizeBotsProviderInfo({}).agentBrowser).toEqual({ allowed: true, t3Enabled: null, projectOverrides: [], warning: null });
    expect(normalizeBotsProviderInfo({ agentBrowser: { allowed: false, t3Enabled: true, projectOverrides: ["p1", 2], warning: "on" } }).agentBrowser).toEqual({
      allowed: false,
      t3Enabled: true,
      projectOverrides: ["p1"],
      warning: "on",
    });
  });

  it("passes the launcher-managed instance environment (the Bots' built PATH) through", () => {
    const info = normalizeBotsProviderInfo({
      sandbox: { available: true, missing: [], toolsBin: "/s/tools/bin" },
      providerEnvironment: [{ name: "PATH", value: "/s/tools/bin:/usr/bin" }, { name: 5, value: "x" }, "junk"],
    });
    expect(info.sandbox.toolsBin).toBe("/s/tools/bin");
    expect(info.providerEnvironment).toEqual([{ name: "PATH", value: "/s/tools/bin:/usr/bin" }]);
  });

  it("is applied to the bots-provider responses", async () => {
    const { fetch } = fakeFetch(() => json(200, { configDir: "/s/claude-bots", mcpServers: { allowed: ["t3-code"] } }));
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    const result = await client.botsProvider();
    expect(result.ok && result.value.mcpServers.unexpected).toEqual([]);
    expect(result.ok && result.value.configDir).toBe("/s/claude-bots");
  });
});

describe("saved rules: what bot-web shows and sends", () => {
  it("shows a rule's exact bytes with bidi, zero-width and control characters spelled out (step 2 review)", () => {
    expect(visibleRuleBytes("/b/notes/plan.md")).toBe("/b/notes/plan.md");
    // A right-to-left override would make the name read as something else.
    expect(visibleRuleBytes("/b/notes/‮dm.nalp")).not.toContain("‮");
    expect(visibleRuleBytes("/b/notes/‮dm.nalp")).toContain("U+202E");
    expect(visibleRuleBytes("/b/a​b")).toContain("U+200B");
    expect(visibleRuleBytes("touch a\rb")).toBe("touch a⟦U+000D⟧b");
    expect(visibleRuleBytes("a\u0007b\u007fc\u0085d")).toBe("a⟦U+0007⟧b⟦U+007F⟧c⟦U+0085⟧d");
  });

  it("sends back the bytes the card showed when it saves a rule", async () => {
    const { calls, fetch } = fakeFetch(() => new Response(JSON.stringify({ rule: null, answered: true, summary: "Edit notes/a.md" }), { headers: { "content-type": "application/json" } }));
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "t", fetch });
    await client.rules.create("scout", { threadId: "thread-1", requestId: "req-1" }, "/b/notes/a.md");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ threadId: "thread-1", requestId: "req-1", exact: "/b/notes/a.md" });
    // "Allow next time" on a card whose session ended: the same, saying so.
    await client.rules.create("scout", { threadId: "thread-1", requestId: "req-2" }, "/b/notes/b.md", { nextTime: true });
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ threadId: "thread-1", requestId: "req-2", exact: "/b/notes/b.md", nextTime: true });
  });

  it("reads the tool Claude recorded for a web card (T3 shows a WebFetch and a WebSearch alike)", async () => {
    const { fetch } = fakeFetch(() => new Response(JSON.stringify({ offered: false, kind: "web-host", summary: null, exact: null, next: false, saved: false, tool: "WebSearch", note: null, reason: "the call is WebSearch, not WebFetch" }), { headers: { "content-type": "application/json" } }));
    const offer = await makeControlClient({ url: "http://127.0.0.1:4779", token: "t", fetch }).rules.check("scout", { threadId: "thread-1", requestId: "req-w" });
    expect(offer.ok && offer.value.tool).toBe("WebSearch");
  });

  it("reads an offer's next (Allow next time) and a destination rule's label", async () => {
    const { fetch } = fakeFetch((url) =>
      url.endsWith("/check")
        ? new Response(JSON.stringify({ offered: true, kind: "edit", summary: "Edit notes/a.md", exact: "/b/notes/a.md", next: true, reason: null }), { headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ status: "ok", problem: null, rules: [{ id: "r_0000000000000001", kind: "destination", match: { app: "slack", tool: "mcp__connectors__slack_chat_post_message", destinationId: "0123456789abcdef" }, label: "mcp__connectors__slack_chat_post_message → #team-ops", createdAt: "2026-10-16T00:00:00Z", origin: { threadId: "t", requestId: "r" }, uses: 0, lastUsedAt: null }] }), { headers: { "content-type": "application/json" } }),
    );
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "t", fetch });
    const offer = await client.rules.check("scout", { threadId: "thread-1", requestId: "req-1" });
    expect(offer.ok && offer.value.next).toBe(true);
    // Not said: not saved yet, and no web tool recorded.
    expect(offer.ok && offer.value.saved).toBe(false);
    expect(offer.ok && offer.value.tool).toBeNull();
    const listed = await client.rules.list("scout");
    expect(listed.ok && listed.value.rules[0]!.label).toBe("mcp__connectors__slack_chat_post_message → #team-ops");
  });
});

describe("roomAsShown (v0.5 review must-fix)", () => {
  const paused = { slug: "crew", problem: null, name: "Crew", purpose: null, members: [], state: "paused", pausedReason: "budget", queued: [], working: null, pending: [], budget: { day: "2026-10-19", spent: 280_000, estimated: 0, limit: 280_000, perTurn: 20_000 }, updatedAt: null } as const;
  it("shows a budget pause only while today's spend is at the limit", () => {
    expect(roomAsShown(paused)).toBe(paused);
    expect(roomAsShown({ ...paused, budget: { ...paused.budget, day: "2026-10-20", spent: 0 } })).toMatchObject({ state: "active", pausedReason: null });
    const stopped = { ...paused, pausedReason: "stopped" as const, budget: { ...paused.budget, spent: 0 } };
    expect(roomAsShown(stopped)).toBe(stopped);
  });
});

describe("drafts.write (Describe a Bot)", () => {
  it("posts the text and returns the reply and the model; an empty reply is a 502, the launcher's refusals come through", async () => {
    const replies = [
      json(200, { reply: '{"name":"Garden Helper"}', model: { instanceId: "fake", model: "default" } }),
      json(200, { reply: "  ", model: { instanceId: "fake", model: "default" } }),
      json(409, { error: "A draft is already being written.", code: "busy" }),
      json(200, { reply: "{}", model: null }),
    ];
    const { calls, fetch } = fakeFetch(() => replies.shift()!);
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    expect(await client.drafts.write("A Bot that tends my garden.")).toEqual({ ok: true, value: { reply: '{"name":"Garden Helper"}', model: { instanceId: "fake", model: "default" } } });
    expect(calls[0]?.url).toBe("http://127.0.0.1:4779/v1/drafts");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.body).toBe(JSON.stringify({ text: "A Bot that tends my garden." }));
    expect(await client.drafts.write("A Bot that tends my garden.")).toEqual({ ok: false, status: 502, error: "The model didn't answer: the reply was empty.", code: "no_answer" });
    expect(await client.drafts.write("A Bot that tends my garden.")).toEqual({ ok: false, status: 409, error: "A draft is already being written.", code: "busy" });
    expect(await client.drafts.write("A Bot that tends my garden.")).toEqual({ ok: true, value: { reply: "{}", model: { instanceId: "", model: "" } } });
  });

  it("owner: reads and sets the owner's name, null when none (or the answer is off), and passes the launcher's refusal through", async () => {
    const answers = [json(200, { name: null }), json(200, { name: "Ada Lovelace", openBotMade: true }), json(200, { name: 42, openBotMade: "yes" }), json(400, { error: "name: at most 60 characters", word: "BAD_REQUEST" }), json(200, { name: null })];
    const { calls, fetch } = fakeFetch(() => answers.shift()!);
    const client = makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch });
    expect(await client.owner.get()).toEqual({ ok: true, value: { name: null, openBotMade: false } });
    // Whether the first Bot was ever made: only a plain true counts.
    expect(await client.owner.set("Ada Lovelace")).toEqual({ ok: true, value: { name: "Ada Lovelace", openBotMade: true } });
    expect(await client.owner.get()).toEqual({ ok: true, value: { name: null, openBotMade: false } });
    const refused = await client.owner.set("x".repeat(61));
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.status).toBe(400);
    expect(await client.owner.set(null)).toEqual({ ok: true, value: { name: null, openBotMade: false } });
    expect(calls.map((call) => `${call.init.method} ${call.url.replace("http://127.0.0.1:4779", "")}`)).toEqual(["GET /v1/owner", "PUT /v1/owner", "GET /v1/owner", "PUT /v1/owner", "PUT /v1/owner"]);
    expect(calls[1]?.init.body).toBe(JSON.stringify({ name: "Ada Lovelace" }));
    expect(calls[4]?.init.body).toBe(JSON.stringify({ name: null }));
  });
});
