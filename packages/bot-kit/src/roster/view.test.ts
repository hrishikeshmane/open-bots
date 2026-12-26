import { describe, expect, it } from "vite-plus/test";

import { deriveAttention } from "./attention.ts";
import { activityAt, isStoppable, pendingRequestLabel, rosterStatus, rowTime, statusLine, statusWord, summarizeMessage, visitWatermark, type RosterThread } from "./status.ts";
import {
  buildRosterView,
  displayName,
  moveSection,
  normalizeSectionName,
  PHONE_PIN_LIMIT,
  phoneOrder,
  phoneSections,
  railRows,
  showsSectionHeadings,
  stepRoster,
  toRosterRow,
  triageOrder,
  updatePinOrder,
  type RosterBotInput,
} from "./view.ts";

const thread = (overrides: Partial<RosterThread> = {}): RosterThread => ({
  id: "t1",
  status: "idle",
  pendingRuntimeRequest: null,
  lastError: null,
  latestRunCompletedAt: null,
  lastVisitedAt: null,
  activityRunStatus: null,
  updatedAt: "2026-10-14T08:00:00.000Z",
  activeRunId: null,
  lastMessage: null,
  ...overrides,
});

const bot = (slug: string, overrides: Partial<Omit<RosterBotInput, "placement">> & { section?: string | null; pinned?: boolean; hidden?: boolean } = {}): RosterBotInput => ({
  slug,
  name: overrides.name ?? slug.replace(/-/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()),
  label: overrides.label ?? null,
  avatar: overrides.avatar ?? { shape: "circle", color: "#7c6cf2" },
  placement: { section: overrides.section ?? null, pinned: overrides.pinned ?? false, hidden: overrides.hidden ?? false },
  thread: overrides.thread === undefined ? thread({ id: `${slug}-home` }) : overrides.thread,
  ...(overrides.handoffs !== undefined ? { handoffs: overrides.handoffs } : {}),
  ...(overrides.primary !== undefined ? { primary: overrides.primary } : {}),
});

const at = (hhmm: string) => `2026-10-14T${hhmm}:00.000Z`;

describe("attention for the roster", () => {
  it("maps attention to the five roster states", () => {
    const status = (overrides: Partial<RosterThread>) => rosterStatus(deriveAttention(thread(overrides)));
    expect(status({ pendingRuntimeRequest: { id: "r", kind: "command" } })).toBe("needs-you");
    expect(status({ status: "running" })).toBe("working");
    expect(status({ status: "preparing" })).toBe("working");
    expect(status({ status: "queued" })).toBe("working");
    expect(status({ latestRunCompletedAt: at("09:00"), lastVisitedAt: at("08:00") })).toBe("unread");
    expect(status({ latestRunCompletedAt: at("09:00"), lastVisitedAt: at("10:00") })).toBe("idle");
    expect(status({})).toBe("idle");
  });

  it("treats T3's post-turn 'waiting' as working, not as needing the user", () => {
    const attention = deriveAttention(thread({ status: "waiting" }));
    expect(attention).toMatchObject({ state: "working", label: "Waiting on results" });
    expect(rosterStatus(deriveAttention(thread({ activityRunStatus: "waiting", status: "completed" })))).toBe("working");
  });

  it("says \"Waiting on results\" only while background work or another chat is out, never for the moment a turn settles (Q-22)", () => {
    expect(deriveAttention(thread({ status: "waiting", backgroundTasks: 1, blockedOnThreadWait: false }))).toMatchObject({ state: "working", label: "Waiting on results" });
    expect(deriveAttention(thread({ activityRunStatus: "waiting", status: "completed", backgroundTasks: 0, blockedOnThreadWait: true }))).toMatchObject({ state: "working", label: "Waiting on results" });
    const settling = thread({ status: "waiting", activityRunStatus: "waiting", backgroundTasks: 0, blockedOnThreadWait: false, lastMessage: { role: "assistant", text: "Here is the reply." } });
    expect(deriveAttention(settling)).toMatchObject({ state: "idle", label: "" });
    expect(statusLine(settling)).toBe("Here is the reply.");
  });

  it("never shows the provider's or the server's error on the row (Q-08)", () => {
    for (const lastError of ["Fake agent: scripted failure", "The provider could not start this turn. Retry the turn; if it keeps failing, check the provider setup and server logs."]) {
      const failed = thread({ status: "failed", lastError, latestRunCompletedAt: at("09:00"), lastVisitedAt: at("08:00") });
      expect(rosterStatus(deriveAttention(failed))).toBe("error");
      expect(statusLine(failed)).toBe("Something went wrong");
    }
  });

  it("shows a failure as an error until it is seen, then as idle with the reason kept", () => {
    const failed = thread({ status: "failed", lastError: "Provider crashed\nstack…", latestRunCompletedAt: at("09:00"), lastVisitedAt: at("08:00") });
    expect(rosterStatus(deriveAttention(failed))).toBe("error");
    expect(statusLine(failed)).toBe("Something went wrong");
    const seen = { ...failed, lastVisitedAt: at("10:00") };
    expect(rosterStatus(deriveAttention(seen))).toBe("idle");
    expect(statusLine(seen)).toBe("Something went wrong");
  });

  it("never suggests `claude auth login` for a signed-out Bot: it names the provider the Bots sign in with (QA v0.4 bug 11)", () => {
    const failed = thread({ status: "failed", lastError: "Claude could not authenticate. For subscription login, run `claude auth login` on this environment's machine, then start a new thread.", latestRunCompletedAt: at("09:00") });
    expect(statusLine(failed, deriveAttention(failed), null, "Amazon Bedrock")).toBe("Sign in to Amazon Bedrock again, then try again.");
    expect(statusLine(failed)).toBe("Sign in to your provider again, then try again.");
  });

  it("reads the failure by T3's class and code, as the chat's card does: a 401 asks for a sign-in whatever its words", () => {
    const byCode = thread({ status: "failed", lastError: "Claude gave up after its retries.", lastErrorClass: "provider_error", lastErrorCode: "api_error_401", latestRunCompletedAt: at("09:00") });
    expect(statusLine(byCode, deriveAttention(byCode), null, "Claude")).toBe("Sign in to Claude again, then try again.");
    expect(statusLine({ ...byCode, lastErrorClass: null, lastErrorCode: null })).not.toMatch(/Sign in/);
    // A network failure whose words mention a sign-in says the network's words.
    const network = thread({ status: "failed", lastError: "Connection reset: the gateway answered \"You are not signed in\".", lastErrorClass: "transport_error", latestRunCompletedAt: at("09:00") });
    expect(statusLine(network)).not.toMatch(/Sign in/);
    expect(statusLine({ ...network, lastErrorClass: null })).toMatch(/Sign in/);
  });

  it("says a turn the Bots' gate stopped didn't start, by its code", () => {
    const stopped = thread({ status: "failed", lastError: "Your Bots' safety settings were missing, so this didn't start.", lastErrorCode: "bots_settings_missing", latestRunCompletedAt: at("09:00"), lastMessage: { role: "user", text: "Hello", fromUser: true } });
    expect(statusLine(stopped)).toBe("Not started: safety settings missing or changed");
  });

  it("says 'Model not available' for a model this account can't use, as the chat's card does (FI-12)", () => {
    const failed = thread({
      status: "failed",
      lastError: "Claude gave up after repeated API errors.",
      latestRunCompletedAt: at("09:00"),
      lastMessage: { role: "assistant", text: "API Error (claude-haiku-4-5): 400 The provided model identifier is invalid.." },
    });
    expect(statusLine(failed)).toBe("Model not available");
    // T3's own message can say it too (Codex's model_not_found).
    expect(statusLine({ ...failed, lastMessage: null, lastError: "unexpected status 404 Not Found: model_not_found" })).toBe("Model not available");
    // Any other API error, or a reply that only talks about one, is a plain failure (never T3's line, Q-08).
    expect(statusLine({ ...failed, lastMessage: { role: "assistant", text: "API Error: 500 Internal server error" } })).toBe("Something went wrong");
    expect(statusLine({ ...failed, lastMessage: { role: "user", text: "The provided model identifier is invalid, why?" } })).toBe("Something went wrong");
  });

  it("names a readiness blocker instead of T3's start error while it stands, on the bots instance only (QA-045)", () => {
    const auth = "Claude could not authenticate. For subscription login, run `claude auth login` on this environment's machine, then start a new thread.";
    const failed = thread({ status: "failed", lastError: auth, model: { instanceId: "claude-bots" }, latestRunCompletedAt: "2026-10-14T19:00:00.000Z" });
    const blocker = { checkId: "sandbox", title: "Bash sandbox unavailable", message: "Bash sandbox unavailable: Bot sessions refuse to start. See Settings › Computer › Sandbox and tools.", action: "sandbox" as const, since: "2026-10-14T18:50:00.000Z" };
    expect(statusLine(failed, deriveAttention(failed), { blocker, botsInstanceId: "claude-bots" })).toBe(blocker.message);
    expect(statusLine(failed, deriveAttention(failed), { blocker: { ...blocker, alone: "Bots login: Not logged in." }, botsInstanceId: "claude-bots" })).toBe("Bots login: Not logged in.");
    // An older failure, or one that isn't login-shaped, keeps its own line (R3-013).
    const older = { ...failed, latestRunCompletedAt: "2026-10-07T10:00:00.000Z" };
    // (the server's signed-out text names `claude auth login`, so it reads as a sign-in: QA v0.4 bug 11)
    expect(statusLine(older, deriveAttention(older), { blocker, botsInstanceId: "claude-bots" })).toBe("Sign in to your provider again, then try again.");
    const crashed = { ...failed, lastError: "Provider crashed" };
    expect(statusLine(crashed, deriveAttention(crashed), { blocker, botsInstanceId: "claude-bots" })).toBe("Something went wrong");
    expect(statusLine(failed, deriveAttention(failed), { blocker: null, botsInstanceId: "claude-bots" })).toBe("Sign in to your provider again, then try again.");
    const onFake = { ...failed, model: { instanceId: "fake" } };
    expect(statusLine(onFake, deriveAttention(onFake), { blocker, botsInstanceId: "claude-bots" })).toBe("Sign in to your provider again, then try again.");
  });
});

describe("status line and word", () => {
  it("reads the Bot's reply markers instead of showing them (honest routines)", () => {
    const last = (text: string) => statusLine(thread({ lastMessage: { role: "assistant", text } }));
    expect(last("NO_REPLY")).toBe("Nothing new");
    expect(last("NO_REPLY - all quiet")).toBe("Nothing new · all quiet");
    expect(last("[ROUTINE_FAILURE] Gmail is disconnected\n\nReconnect it.")).toBe("Failed: Gmail is disconnected");
    // A provider's limit notice is never the Bot's words.
    expect(last("You've hit your session limit · resets 4:10pm")).toBe("Hit plan limit · resets 4:10pm");
    expect(last("All caught up.")).toBe("All caught up.");
    expect(statusLine(thread({ lastMessage: { role: "user", text: "NO_REPLY" } }))).toBe("You: NO_REPLY");
  });

  it("names the pending request by kind", () => {
    // T3 files app and MCP tool calls under "command" too: alone, the kind stays neutral (QA-005).
    expect(statusLine(thread({ pendingRuntimeRequest: { id: "r", kind: "command" }, lastMessage: { role: "assistant", text: "Old" } }))).toBe("Needs your approval");
    expect(pendingRequestLabel("file-change")).toBe("Wants to edit files");
    expect(pendingRequestLabel("user_input")).toBe("Has a question");
    expect(pendingRequestLabel("auth_refresh")).toBe("Needs you to sign in again");
    expect(pendingRequestLabel("mcp-elicitation")).toBe("Wants to use an app");
    expect(pendingRequestLabel("something-new")).toBe("Needs your approval");
  });

  it("says what a pending request is about once the thread was read, like its chat card (QA-005)", () => {
    const tool = (toolName: string, value: Record<string, unknown>, sourceKey: string | null = null) =>
      ({ kind: "tool", id: "i1", toolName, toolSource: sourceKey ? { key: sourceKey, name: "connectors", kind: "mcp" } : null, input: { kind: "object", value } }) as never;
    const waiting = (detailTool: unknown, extra: Record<string, unknown> = {}) =>
      statusLine(
        thread({
          pendingRuntimeRequest: { id: "r1", kind: "command" },
          pendingDetail: { requestId: "r1", requestKind: "command", appName: null, tool: detailTool as never, ...extra },
        }),
      );
    // /script inbox-draft: an outbound Gmail send is a draft card.
    expect(waiting(tool("connectors.gmail_users_messages_send", { to: "Lilet Park <lilet.park@northwind.example>", subject: "Re: Q4 renewal", body: "Hi" }))).toBe(
      "Wants to send an email to Lilet Park",
    );
    expect(waiting(tool("mcp__connectors__gmail_users_messages_send", {}))).toBe("Wants to send an email");
    // The mockup's "Wants to post in #team-ops".
    expect(waiting(tool("connectors.slack_chat_post_message", { channel: "#team-ops", text: "Standup notes" }))).toBe("Wants to post in #team-ops");
    // /script approval: a connector write that is no draft names its app.
    expect(waiting(tool("connectors.notes_notes_create", { title: "Vendor sync" }))).toBe("Wants to use Notes");
    expect(waiting(tool("gmail_users_labels_create", { name: "Receipts" }, "mcp:connectors"))).toBe("Wants to use Gmail");
    // A real command, a file change, another MCP tool, an app request.
    expect(waiting({ kind: "command", id: "c1", command: "rm -rf ./tmp/exports" })).toBe("Wants to run a command");
    // A WebFetch (T3 files it as `command`, about no tool item).
    expect(waiting(null, { web: "fetch" })).toBe("Wants to fetch a web page");
    expect(waiting({ kind: "file_change", id: "f1", paths: ["notes.md"] })).toBe("Wants to edit files");
    expect(waiting(tool("mcp__github__create_issue", { title: "x" }))).toBe("Wants to use a tool");
    // A browser confirm says so, never its summary or token (Claude's ask and Codex's elicitation).
    expect(waiting(tool("mcp__computer__preview_confirm", { token: "cu_x", summary: "Open shop.example?" }))).toBe("Wants to use the browser");
    expect(waiting(null, { requestKind: "mcp-elicitation", appName: "computer" })).toBe("Wants to use the browser");
    expect(waiting(null, { requestKind: "mcp-elicitation", appName: "Linear" })).toBe("Wants to use Linear");
    // Nothing linked: the kind's words.
    expect(waiting(null)).toBe("Needs your approval");
    // A detail fetched for an earlier request is not this one's.
    expect(
      statusLine(
        thread({
          pendingRuntimeRequest: { id: "r2", kind: "command" },
          pendingDetail: { requestId: "r1", requestKind: "command", appName: null, tool: tool("connectors.notes_notes_create", {}) },
        }),
      ),
    ).toBe("Needs your approval");
    expect(toRosterRow(bot("cos", { thread: thread({ pendingRuntimeRequest: { id: "r9", kind: "command" } }) })).pendingRequestId).toBe("r9");
  });

  it("summarizes the latest message, marking the user's own", () => {
    expect(statusLine(thread({ lastMessage: { role: "assistant", text: "**Archived** 14 [newsletters](https://x)\n\nMore" } }))).toBe("Archived 14 newsletters");
    expect(statusLine(thread({ lastMessage: { role: "user", text: "Send it." } }))).toBe("You: Send it.");
    expect(statusLine(thread())).toBe("No messages yet");
    expect(statusLine(null)).toBe("No chat yet");
  });

  it("stays blank while the message is unknown, and marks only the person's own words", () => {
    expect(statusLine(thread({ lastMessage: undefined }))).toBe("");
    expect(statusLine(thread({ lastMessage: undefined, status: "running" }))).toBe("Working…");
    expect(statusLine(thread({ lastMessage: { role: "user", text: "Morning scan", fromUser: false } }))).toBe("Morning scan");
    expect(statusLine(thread({ lastMessage: { role: "user", text: "Go", fromUser: true } }))).toBe("You: Go");
  });

  it("names the creation intro (an intro stopped before the Bot replied), never as the owner's", () => {
    const intro = "[open-bots intro]\nThis message is from OpenBots, not from your owner.";
    // The intro of thread t1 has the fixed id openbots-intro:t1 (bots/intro.ts introIds).
    expect(statusLine(thread({ lastMessage: { messageId: "openbots-intro:t1", role: "user", text: intro } }))).toBe("Getting to know you");
    expect(statusLine(thread({ lastMessage: { messageId: "openbots-intro:t1", role: "user", text: intro, fromUser: true } }))).toBe("Getting to know you");
    // A restarted intro (RC-17) has its own attempt id.
    expect(statusLine(thread({ lastMessage: { messageId: "openbots-intro:t1:2", role: "user", text: intro, fromUser: true } }))).toBe("Getting to know you");
    // Only the user-role message open-bots sent: a Bot quoting it is just its text.
    expect(statusLine(thread({ lastMessage: { messageId: "openbots-intro:t1", role: "assistant", text: intro } }))).not.toBe("Getting to know you");
  });

  it("reads the marker as text in any other message: the owner typing it, another thread's intro id, none", () => {
    const intro = "[open-bots intro]\nThis message is from OpenBots, not from your owner.";
    expect(statusLine(thread({ lastMessage: { messageId: "m-owner", role: "user", text: intro, fromUser: true } }))).toBe("You: [open-bots intro]");
    expect(statusLine(thread({ lastMessage: { messageId: "openbots-intro:t2", role: "user", text: intro, fromUser: false } }))).toBe("[open-bots intro]");
    expect(statusLine(thread({ lastMessage: { role: "user", text: intro, fromUser: false } }))).not.toBe("Getting to know you");
  });

  it("says what the Bot is doing while the user's message is the latest", () => {
    expect(statusLine(thread({ status: "running", lastMessage: { role: "user", text: "Go" } }))).toBe("Working…");
    // A message fetched before the run would be stale: working lines come from the shell.
    expect(statusLine(thread({ status: "running", lastMessage: { role: "assistant", text: "Sourcing SF infra · 3 of 5" } }))).toBe("Working…");
    expect(statusLine(thread({ status: "starting" }))).toBe("Thinking…");
  });

  it("gives phones a word only when it says more than the dot", () => {
    expect(statusWord("needs-you", "command")).toBe("Approval");
    expect(statusWord("needs-you", "user_input")).toBe("Question");
    expect(statusWord("working", null)).toBe("Working");
    expect(statusWord("error", null)).toBe("Failed");
    expect(statusWord("unread", null)).toBeNull();
    expect(statusWord("idle", null)).toBeNull();
  });

  it("strips markdown to one plain line", () => {
    expect(summarizeMessage("# Morning\n- [x] done")).toBe("Morning");
    expect(summarizeMessage("> quoted `code` and _emphasis_ ![chart](a.png)")).toBe("quoted code and emphasis chart");
    expect(summarizeMessage("```ts\nconst a = 1;\n```")).toBe("const a = 1;");
    expect(summarizeMessage("---\n\nAfter the rule")).toBe("After the rule");
    expect(summarizeMessage("x".repeat(200), 20)).toHaveLength(20);
  });

  it("is linear on lines built to make a regex backtrack (review of v0.3 polish: `[`×200k took 45 s)", () => {
    for (const input of ["[".repeat(200_000), "<a ".repeat(100_000), "[a](".repeat(50_000), "![x](".repeat(50_000), "<".repeat(200_000), "_a".repeat(100_000)]) {
      const started = performance.now();
      summarizeMessage(input);
      // A backtracking regex took 45 s here; 500 ms still catches that by 90x and holds on a busy
      // machine (50 ms flaked at 55 ms while builders ran).
      expect(performance.now() - started, input.slice(0, 8)).toBeLessThan(500);
    }
    // Links and tags still read as before.
    expect(summarizeMessage("See <b>this</b> [the doc](https://x.com) and ![img](a.png)")).toBe("See this the doc and img");
  });

  it("knows activity and whether a run can be stopped", () => {
    expect(activityAt(thread({ updatedAt: at("07:42") }))).toBe(Date.parse(at("07:42")));
    expect(activityAt(null)).toBeNull();
    expect(isStoppable(thread({ status: "running", activeRunId: "run-1" }))).toBe(true);
    expect(isStoppable(thread({ status: "starting", activeRunId: "run-1" }))).toBe(true);
    // Queued only: no run to interrupt yet.
    expect(isStoppable(thread({ status: "queued", activeRunId: null }))).toBe(false);
    expect(isStoppable(thread({ activeRunId: "run-1" }))).toBe(false);
    expect(isStoppable(thread())).toBe(false);
    // Waiting on the user is not running: Stop all leaves the request to its chat.
    expect(isStoppable(thread({ status: "running", activeRunId: "run-1", pendingRuntimeRequest: { id: "r", kind: "command" } }))).toBe(false);
  });

  it("times a row by real activity, not by T3's bookkeeping updatedAt (QA-031)", () => {
    // A run finished at 16:43; T3 reaped the idle agent at 17:13 and bumped updatedAt.
    const reaped = thread({ updatedAt: at("17:13"), latestRunStartedAt: at("16:42"), latestRunCompletedAt: at("16:43"), latestUserMessageAt: at("16:42") });
    expect(activityAt(reaped)).toBe(Date.parse(at("16:43")));
    // A message sent (queued, or a routine's) after the last run counts.
    expect(activityAt(thread({ updatedAt: at("17:13"), latestRunCompletedAt: at("16:43"), latestUserMessageAt: at("16:50") }))).toBe(Date.parse(at("16:50")));
    // A request asked mid-run is newer than the run's start.
    expect(activityAt(thread({ latestRunStartedAt: at("09:00"), pendingRuntimeRequest: { id: "r", kind: "command", createdAt: at("09:05") } }))).toBe(Date.parse(at("09:05")));
    // Nothing happened yet: when the thread was made, else its row time.
    expect(activityAt(thread({ createdAt: at("08:00"), updatedAt: at("09:30") }))).toBe(Date.parse(at("08:00")));

    // The sections keep the order the activity gave.
    const view = buildRosterView([
      bot("research", { thread: reaped }),
      bot("travel", { thread: thread({ updatedAt: at("17:00"), latestRunCompletedAt: at("17:00") }) }),
    ]);
    expect(view.order.map((row) => row.slug)).toEqual(["travel", "research"]);
    expect(view.order[1]!.activityAt).toBe(Date.parse(at("16:43")));
  });

  it("marks read up to the shell row's own newest time, never the client clock", () => {
    expect(visitWatermark({ updatedAt: at("09:00"), latestRunCompletedAt: at("08:59") })).toBe(at("09:00"));
    expect(visitWatermark({ updatedAt: at("09:00"), latestRunCompletedAt: at("09:05") })).toBe(at("09:05"));
    expect(visitWatermark({ updatedAt: "", latestRunCompletedAt: null })).toBeNull();
    expect(visitWatermark(null)).toBeNull();
  });

  it("formats the phone row's time like the mockup", () => {
    const now = Date.parse("2026-10-14T15:00:00.000Z"); // a Wednesday
    const timeZone = "UTC";
    expect(rowTime(Date.parse(at("07:42")), now, "en-US", timeZone)).toBe("7:42 AM");
    expect(rowTime(Date.parse("2026-10-13T20:00:00.000Z"), now, "en-US", timeZone)).toBe("Yesterday");
    expect(rowTime(Date.parse("2026-10-11T20:00:00.000Z"), now, "en-US", timeZone)).toBe("Sun");
    expect(rowTime(Date.parse("2026-09-01T20:00:00.000Z"), now, "en-US", timeZone)).toBe("Sep 1");
    expect(rowTime(Date.parse("2025-09-01T20:00:00.000Z"), now, "en-US", timeZone)).toBe("Sep 1, 2025");
    expect(rowTime(null, now)).toBeNull();
  });

  it("dates a row by the calendar: across a DST change, a year ago, on 29 February", () => {
    const zone = "America/New_York";
    // Monday Mar 9, 12:30 AM, after a 23-hour Sunday: Sunday 10 PM is yesterday, Saturday 9 PM is not.
    const monday = Date.parse("2026-03-09T04:30:00.000Z");
    expect(rowTime(Date.parse("2026-03-09T02:00:00.000Z"), monday, "en-US", zone)).toBe("Yesterday");
    expect(rowTime(Date.parse("2026-03-08T02:00:00.000Z"), monday, "en-US", zone)).toBe("Sat");
    const today = Date.parse("2026-12-14T15:00:00.000Z");
    expect(rowTime(Date.parse("2025-12-14T15:00:00.000Z"), today, "en-US", zone)).toBe("Dec 14, 2025");
    expect(rowTime(Date.parse("2024-02-29T15:00:00.000Z"), today, "en-US", zone)).toBe("Feb 29, 2024");
    expect(rowTime(Date.parse("2028-02-29T15:00:00.000Z"), Date.parse("2028-03-01T15:00:00.000Z"), "en-US", zone)).toBe("Yesterday");
  });
});

describe("buildRosterView", () => {
  // The mockup's roster: Daily (pinned three), Projects, Personal.
  const roster: ReadonlyArray<RosterBotInput> = [
    bot("chief-of-staff", { section: "Daily", pinned: true, label: "Primary", thread: thread({ id: "cos", updatedAt: at("07:42"), pendingRuntimeRequest: { id: "r", kind: "permission" } }) }),
    bot("inbox-triage", { section: "Daily", pinned: true, thread: thread({ id: "inbox", updatedAt: at("07:35"), latestRunCompletedAt: at("07:35"), lastMessage: { role: "assistant", text: "Archived 14 newsletters" } }) }),
    bot("expense-manager", { section: "Daily", pinned: true, thread: thread({ id: "exp", updatedAt: "2026-10-12T09:00:00.000Z" }) }),
    bot("talent-scout", { section: "Projects", thread: thread({ id: "talent", updatedAt: at("08:22"), status: "running", activeRunId: "run-7" }) }),
    bot("latency-watch", { section: "Projects", thread: thread({ id: "lat", updatedAt: at("08:00") }) }),
    bot("travel-planner", { section: "Personal", thread: thread({ id: "travel", updatedAt: "2026-10-13T12:00:00.000Z" }) }),
    bot("apartment-hunter", { section: "Personal", thread: thread({ id: "apt", updatedAt: "2026-10-13T08:00:00.000Z", latestRunCompletedAt: "2026-10-13T08:00:00.000Z" }) }),
    bot("old-helper", { hidden: true }),
    bot("scratch", { thread: null }),
  ];
  const options = { sectionOrder: ["Daily", "Projects", "Personal"], pinOrder: ["chief-of-staff", "inbox-triage", "expense-manager"] };

  it("builds the desktop sections in the user's order, default section last, hidden left out", () => {
    const view = buildRosterView(roster, options);
    expect(view.sections.map((section) => [section.title, section.rows.map((row) => row.slug)])).toEqual([
      ["Daily", ["chief-of-staff", "inbox-triage", "expense-manager"]],
      ["Projects", ["talent-scout", "latency-watch"]],
      ["Personal", ["travel-planner", "apartment-hunter"]],
      ["Bots", ["scratch"]],
    ]);
    expect(view.hiddenCount).toBe(1);
    expect(view.sectionNames).toEqual(["Daily", "Projects", "Personal"]);
    expect(view.order.map((row) => row.slug)).toEqual(view.sections.flatMap((section) => section.rows.map((row) => row.slug)));
  });

  it("orders unlisted sections alphabetically after the listed ones", () => {
    const view = buildRosterView(roster, { sectionOrder: ["Personal"] });
    expect(view.sections.map((section) => section.title)).toEqual(["Personal", "Daily", "Projects", "Bots"]);
  });

  it("puts pinned Bots first in a section, in pin order, then the rest by activity", () => {
    const mixed = [
      bot("a", { section: "S", thread: thread({ updatedAt: at("12:00") }) }),
      bot("b", { section: "S", pinned: true, thread: thread({ updatedAt: at("01:00") }) }),
      bot("c", { section: "S", pinned: true, thread: thread({ updatedAt: at("02:00") }) }),
      bot("d", { section: "S", thread: thread({ updatedAt: at("13:00") }) }),
    ];
    const view = buildRosterView(mixed, { pinOrder: ["c", "b"] });
    expect(view.sections[0]?.rows.map((row) => row.slug)).toEqual(["c", "b", "d", "a"]);
    expect(view.pinned.map((row) => row.slug)).toEqual(["c", "b"]);
  });

  it("treats a working Bot as the newest activity, whatever its last update", () => {
    const view = buildRosterView([
      bot("fresh", { thread: thread({ updatedAt: at("12:00") }) }),
      bot("busy", { thread: thread({ updatedAt: at("06:00"), status: "running" }) }),
    ]);
    expect(view.sections[0]?.rows.map((row) => row.slug)).toEqual(["busy", "fresh"]);
  });

  it("pins Bots missing from the pin order after it, by name", () => {
    const view = buildRosterView([bot("zed", { pinned: true }), bot("amy", { pinned: true }), bot("max", { pinned: true })], { pinOrder: ["max"] });
    expect(view.pinned.map((row) => row.slug)).toEqual(["max", "amy", "zed"]);
  });

  it("gives phones the desktop's sections in its order under the pin grid, never repeating a pin", () => {
    const view = buildRosterView(roster, { ...options, phonePinLimit: PHONE_PIN_LIMIT });
    expect(view.pinnedShown.map((row) => row.slug)).toEqual(["chief-of-staff", "inbox-triage", "expense-manager"]);
    // Daily holds only pins: the grid shows them, so the list has no Daily.
    expect(phoneSections(view).map((section) => [section.title, section.rows.map((row) => row.slug)])).toEqual([
      ["Projects", ["talent-scout", "latency-watch"]],
      ["Personal", ["travel-planner", "apartment-hunter"]],
      ["Bots", ["scratch"]],
    ]);
    // The keys walk the phone home top to bottom: the grid, then the list.
    expect(phoneOrder(view).map((row) => row.slug)).toEqual(["chief-of-staff", "inbox-triage", "expense-manager", "talent-scout", "latency-watch", "travel-planner", "apartment-hunter", "scratch"]);
  });

  it("keeps a lone pin a row in its section on the phone, where the desktop shows it", () => {
    const view = buildRosterView([bot("a", { section: "S", thread: thread({ updatedAt: at("12:00") }) }), bot("b", { section: "S", pinned: true }), bot("c")], { phonePinLimit: PHONE_PIN_LIMIT });
    expect(phoneSections(view)).toBe(view.sections);
    expect(phoneOrder(view)).toBe(view.order);
    expect(view.order.map((row) => row.slug)).toEqual(["b", "a", "c"]);
  });

  it("derives each row's state, words, line and actions", () => {
    const rows = new Map(buildRosterView(roster, options).order.map((row) => [row.slug, row]));
    expect(rows.get("chief-of-staff")).toMatchObject({ status: "needs-you", statusWord: "Approval", statusLine: "Needs your permission", label: "Primary", unread: true });
    expect(rows.get("inbox-triage")).toMatchObject({ status: "unread", statusWord: null, statusLine: "Archived 14 newsletters", canMarkUnread: false });
    expect(rows.get("talent-scout")).toMatchObject({ status: "working", statusWord: "Working", stoppable: true, activeRunId: "run-7" });
    expect(rows.get("latency-watch")).toMatchObject({ status: "idle", canMarkUnread: false, stoppable: false });
    expect(rows.get("scratch")).toMatchObject({ status: "idle", statusLine: "No chat yet", threadId: null });
    const seen = toRosterRow(bot("seen", { thread: thread({ latestRunCompletedAt: at("07:00"), lastVisitedAt: at("08:00") }) }));
    expect(seen.canMarkUnread).toBe(true);
    expect(seen.latestRunCompletedAt).toBe(Date.parse(at("07:00")));
  });

  it("counts states over visible Bots", () => {
    expect(buildRosterView(roster, options).counts).toEqual({ "needs-you": 1, error: 0, unread: 2, working: 1, idle: 4 });
  });

  it("normalizes section names", () => {
    expect(normalizeSectionName("  Daily   ops ")).toBe("Daily ops");
    expect(normalizeSectionName("   ")).toBeNull();
    const view = buildRosterView([bot("a", { section: " Daily " }), bot("b", { section: "Daily" })]);
    expect(view.sections.map((section) => [section.title, section.rows.length])).toEqual([["Daily", 2]]);
  });
});

describe("section headings (simplify-v04 change 4)", () => {
  it("are hidden while every Bot is in the default section", () => {
    expect(showsSectionHeadings(buildRosterView([bot("a"), bot("b", { pinned: true })]))).toBe(false);
  });

  it("show once the user has made a section", () => {
    expect(showsSectionHeadings(buildRosterView([bot("a"), bot("b", { section: "Daily" })]))).toBe(true);
  });

  it("show once a room sits under the Bots, so Rooms is never the only label (shell design §2)", () => {
    expect(showsSectionHeadings(buildRosterView([bot("a")]), { rooms: true })).toBe(true);
    expect(showsSectionHeadings(buildRosterView([bot("a")]), { rooms: false })).toBe(false);
  });
});

describe("sidebar order (Settings › General, shell design §7)", () => {
  const bots = [
    bot("zed", { thread: thread({ id: "z", updatedAt: at("09:00") }) }),
    bot("amy", { thread: thread({ id: "a", updatedAt: at("07:00") }) }),
    bot("kim", { thread: thread({ id: "k", updatedAt: at("08:00"), status: "running" }) }),
    bot("pia", { pinned: true, thread: thread({ id: "p", updatedAt: at("06:00") }) }),
  ];
  const slugs = (order: ReadonlyArray<{ readonly slug: string }>) => order.map((row) => row.slug);

  it("is recent by default: pins first, then working, then the latest news", () => {
    expect(slugs(buildRosterView(bots).order)).toEqual(["pia", "kim", "zed", "amy"]);
  });

  it("holds the owner's order with 'yours': pins first, then their list, then by name; news never moves a row", () => {
    expect(slugs(buildRosterView(bots, { sidebarOrder: "yours" }).order)).toEqual(["pia", "amy", "kim", "zed"]);
    expect(slugs(buildRosterView(bots, { sidebarOrder: "yours", ownOrder: ["zed", "pia"] }).order)).toEqual(["pia", "zed", "amy", "kim"]);
  });
});

describe("the roster's words (simplify-v04 change 4: status as words, not colour)", () => {
  it("gives every state that needs a glance a word; idle and unread get none (a time and the unread dot)", () => {
    expect(statusWord("needs-you", "command")).toBe("Approval");
    expect(statusWord("needs-you", "user_input")).toBe("Question");
    expect(statusWord("needs-you", "auth_refresh")).toBe("Sign-in");
    expect(statusWord("working", null)).toBe("Working");
    expect(statusWord("error", null)).toBe("Failed");
    expect(statusWord("idle", null)).toBeNull();
    expect(statusWord("unread", null)).toBeNull();
  });
});

describe("keyboard navigation", () => {
  const order = [{ slug: "a" }, { slug: "b" }, { slug: "c" }];

  it("steps through the roster and stays put at the ends", () => {
    expect(stepRoster(order, "a", 1)).toBe("b");
    expect(stepRoster(order, "b", -1)).toBe("a");
    expect(stepRoster(order, "c", 1)).toBe("c");
    expect(stepRoster(order, "a", -1)).toBe("a");
  });

  it("enters from outside the roster at the top (↓) or bottom (↑)", () => {
    expect(stepRoster(order, null, 1)).toBe("a");
    expect(stepRoster(order, null, -1)).toBe("c");
    expect(stepRoster(order, "hidden-bot", 1)).toBe("a");
    expect(stepRoster([], null, 1)).toBeNull();
  });

  it("lists what waits on the user first for the palette", () => {
    const rows = buildRosterView([
      bot("idle-a", { thread: thread({ updatedAt: at("12:00") }) }),
      bot("working", { thread: thread({ updatedAt: at("11:00"), status: "running" }) }),
      bot("unread", { thread: thread({ updatedAt: at("10:00"), latestRunCompletedAt: at("10:00") }) }),
      bot("needs", { thread: thread({ updatedAt: at("09:00"), pendingRuntimeRequest: { id: "r", kind: "command" } }) }),
    ]).order;
    // Roster order is working, idle-a, unread, needs (working Bots lead recency).
    expect(triageOrder(rows).map((row) => row.slug)).toEqual(["needs", "unread", "working", "idle-a"]);
  });

  it("moves sections and keeps the pin order", () => {
    expect(moveSection(["A", "B", "C"], "B", -1)).toEqual(["B", "A", "C"]);
    expect(moveSection(["A", "B", "C"], "C", 1)).toEqual(["A", "B", "C"]);
    expect(updatePinOrder(["a", "b"], "c", true)).toEqual(["a", "b", "c"]);
    expect(updatePinOrder(["a", "b"], "a", true)).toEqual(["b", "a"]);
    expect(updatePinOrder(["a", "b"], "a", false)).toEqual(["b"]);
  });
});

describe("the phone pin grid (Fable's pins decision)", () => {
  const pins = (count: number, statuses: Record<number, Partial<RosterThread>> = {}) =>
    Array.from({ length: count }, (_, index) => bot(`p${index + 1}`, { pinned: true, thread: thread({ id: `t${index + 1}`, ...statuses[index + 1] }) }));
  const pinOrder = Array.from({ length: 12 }, (_, index) => `p${index + 1}`);
  const slugs = (rows: ReadonlyArray<{ readonly slug: string }>) => rows.map((row) => row.slug);

  it("shows every pin within the limit, and no More tile", () => {
    const view = buildRosterView(pins(6), { pinOrder, phonePinLimit: PHONE_PIN_LIMIT });
    expect(slugs(view.pinnedShown)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    expect(view.pinnedMore).toBeNull();
  });

  it("past the limit, the last cell is a +N tile for the rest; ⌘1…9 and the list are unchanged", () => {
    const view = buildRosterView([...pins(11), bot("loose")], { pinOrder, phonePinLimit: PHONE_PIN_LIMIT });
    expect(slugs(view.pinnedShown)).toEqual(["p1", "p2", "p3", "p4", "p5"]);
    expect(view.pinnedMore).toMatchObject({ count: 6, status: null });
    expect(slugs(view.pinnedMore!.rows)).toEqual(["p6", "p7", "p8", "p9", "p10", "p11"]);
    // ⌘1…9 index every pin; pins past the grid are not repeated in the phone's list.
    expect(view.pinned).toHaveLength(11);
    expect(phoneSections(view).flatMap((section) => slugs(section.rows))).toEqual(["loose"]);
    // No cap without the option (desktop, commands).
    expect(buildRosterView(pins(11), { pinOrder }).pinnedMore).toBeNull();
  });

  it("the More tile carries the badge of a hidden pin that waits on you or failed", () => {
    const failed = { status: "failed", lastError: "boom", latestRunCompletedAt: at("09:00"), lastVisitedAt: at("08:00") };
    const waiting = { pendingRuntimeRequest: { id: "r", kind: "command" } };
    // Two cells and a More tile: three that need you can't all have a cell.
    expect(buildRosterView(pins(8, { 6: failed, 7: failed, 8: failed }), { pinOrder, phonePinLimit: 3 }).pinnedMore?.status).toBe("error");
    expect(buildRosterView(pins(8, { 6: waiting, 7: waiting, 8: waiting }), { pinOrder, phonePinLimit: 3 }).pinnedMore?.status).toBe("needs-you");
    // A shown pin's state is its own tile's.
    expect(buildRosterView(pins(8, { 2: waiting }), { pinOrder, phonePinLimit: 6 }).pinnedMore?.status).toBeNull();
  });

  it("past the limit, the pins that need you get the cells first, shown in pin order (QA Q-28)", () => {
    const failed = { status: "failed", lastError: "boom", latestRunCompletedAt: at("09:00"), lastVisitedAt: at("08:00") };
    const waiting = { pendingRuntimeRequest: { id: "r", kind: "command" } };
    // 11 pins, five cells: p9 and p11 wait on you, p7 failed; the idle p1… fill what is left.
    const view = buildRosterView(pins(11, { 7: failed, 9: waiting, 11: waiting }), { pinOrder, phonePinLimit: PHONE_PIN_LIMIT });
    expect(slugs(view.pinnedShown)).toEqual(["p1", "p2", "p7", "p9", "p11"]);
    expect(slugs(view.pinnedMore!.rows)).toEqual(["p3", "p4", "p5", "p6", "p8", "p10"]);
    expect(view.pinnedMore).toMatchObject({ count: 6, status: null });
    // ⌘1…9 still index every pin in pin order; the phone's list still leaves every pin out.
    expect(slugs(view.pinned)).toEqual(pinOrder.slice(0, 11));
    expect(phoneSections(view)).toEqual([]);
    // Within the limit nothing moves: the order is the owner's.
    expect(slugs(buildRosterView(pins(6, { 6: waiting }), { pinOrder, phonePinLimit: PHONE_PIN_LIMIT }).pinnedShown)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
  });
});

describe("display names", () => {
  it("drops control and bidi characters (they draw as boxes or reorder text), keeping emoji joins", () => {
    expect(displayName("\u202EFox\u202C")).toBe("Fox");
    expect(displayName("\u0007Priya\u2066 Patel\u2069")).toBe("Priya Patel");
    expect(displayName("Line\u2028break")).toBe("Linebreak");
    expect(displayName("👩\u200D💻 Dev  Bot")).toBe("👩\u200D💻 Dev Bot");
    expect(displayName("مساعد العقود")).toBe("مساعد العقود");
    // Nothing left: the row falls back to the slug.
    expect(toRosterRow(bot("only-controls", { name: "\u202E\u0001" })).name).toBe("only-controls");
  });
});

describe("handoffs in the roster (QA v0.2 design note; Fable as-built r1)", () => {
  const waiting = { waiting: "Waits for you · Handoff to Inbox Concierge", awaiting: null };
  const awaiting = { waiting: null, awaiting: "Waiting for Inbox Concierge's answer" };

  it("makes a Bot whose chat holds a waiting handoff or answer need you, with its line and word", () => {
    const row = toRosterRow(bot("research-analyst", { handoffs: waiting }));
    expect(row).toMatchObject({ status: "needs-you", statusLine: "Waits for you · Handoff to Inbox Concierge", statusWord: "Handoff", unread: true, handoffWaiting: true });
    // Over news, a failure and work: it waits on you.
    expect(toRosterRow(bot("a", { handoffs: waiting, thread: thread({ latestRunCompletedAt: at("09:00"), lastVisitedAt: at("08:00") }) })).status).toBe("needs-you");
    expect(toRosterRow(bot("a", { handoffs: waiting, thread: thread({ status: "failed", lastError: "boom", latestRunCompletedAt: at("09:00") }) })).status).toBe("needs-you");
    const working = toRosterRow(bot("a", { handoffs: waiting, thread: thread({ status: "running", activeRunId: "run-1" }) }));
    expect(working).toMatchObject({ status: "needs-you", statusLine: "Waits for you · Handoff to Inbox Concierge", stoppable: true });
  });

  it("dates the row by when the handoff it waits on came, not by its quiet home chat", () => {
    const quiet = thread({ createdAt: at("09:24") });
    expect(toRosterRow(bot("writer", { thread: quiet, handoffs: { ...waiting, waitingAt: Date.parse(at("09:45")) } })).activityAt).toBe(Date.parse(at("09:45")));
    // An older handoff never moves a newer home chat back; and only while it waits.
    expect(toRosterRow(bot("writer", { thread: thread({ latestRunCompletedAt: at("10:00") }), handoffs: { ...waiting, waitingAt: Date.parse(at("09:45")) } })).activityAt).toBe(Date.parse(at("10:00")));
    expect(toRosterRow(bot("writer", { thread: quiet, handoffs: { ...awaiting, waitingAt: Date.parse(at("09:45")) } })).activityAt).toBe(Date.parse(at("09:24")));
  });

  it("carries the primary Bot's star (absent: not primary)", () => {
    expect(toRosterRow(bot("a", { primary: true })).primary).toBe(true);
    expect(toRosterRow(bot("a")).primary).toBe(false);
  });

  it("leaves a pending request its line: it is the newest thing in the chat", () => {
    const row = toRosterRow(bot("a", { handoffs: waiting, thread: thread({ pendingRuntimeRequest: { id: "r1", kind: "user_input" } }) }));
    expect(row).toMatchObject({ status: "needs-you", statusLine: "Has a question", statusWord: "Question", handoffWaiting: false });
  });

  it("says the answer it waits for instead of idle, and only instead of idle", () => {
    expect(toRosterRow(bot("a", { handoffs: awaiting, thread: thread({ lastMessage: { role: "assistant", text: "Asked Inbox Concierge." } }) }))).toMatchObject({
      status: "idle",
      statusLine: "Waiting for Inbox Concierge's answer",
      handoffWaiting: false,
      unread: false,
    });
    expect(toRosterRow(bot("a", { handoffs: awaiting, thread: thread({ status: "running", activeRunId: "run-1" }) })).statusLine).toBe("Working\u2026");
    const unread = thread({ latestRunCompletedAt: at("09:00"), lastVisitedAt: at("08:00"), lastMessage: { role: "assistant", text: "Done." } });
    expect(toRosterRow(bot("a", { handoffs: awaiting, thread: unread })).statusLine).toBe("Done.");
    const seenFailure = thread({ status: "failed", lastError: "boom", latestRunCompletedAt: at("09:00"), lastVisitedAt: at("10:00") });
    expect(toRosterRow(bot("a", { handoffs: awaiting, thread: seenFailure })).statusLine).toBe("Something went wrong");
  });

  it("counts a waiting handoff in the needs-you count, lists it first for the palette, and badges the More tile", () => {
    const view = buildRosterView([bot("a", { handoffs: waiting }), bot("b"), bot("c", { handoffs: awaiting })]);
    expect(view.counts["needs-you"]).toBe(1);
    expect(triageOrder(view.order)[0]?.slug).toBe("a");
    // One cell: the waiting handoff takes it; a second one behind the More tile badges it.
    const pins = buildRosterView([bot("p1", { pinned: true }), bot("p2", { pinned: true, handoffs: waiting }), bot("p3", { pinned: true, handoffs: waiting })], { phonePinLimit: 2 });
    expect(pins.pinnedShown.map((row) => row.slug)).toEqual(["p2"]);
    expect(pins.pinnedMore?.status).toBe("needs-you");
    expect(toRosterRow(bot("a", { handoffs: null })).handoffWaiting).toBe(false);
  });
});

describe("the row's preview reads as the chat does (CP-09)", () => {
  const last = (role: "user" | "assistant", text: string) => statusLine(thread({ lastMessage: { role, text } }));
  const block = '```openbots-handoff\n{"to":"openbot","task":"Draft a two-line welcome note for new analysts."}\n```';

  it("drops a handoff block's JSON and shows the words around it (shot 47)", () => {
    expect(last("assistant", `${block}\n\nCheers`)).toBe("Cheers");
    expect(last("assistant", `I'll ask OpenBot.\n\n${block}`)).toBe("I'll ask OpenBot.");
    expect(last("assistant", block)).toBe("Handed off a task");
    expect(last("assistant", '```openbots-routine\n{"title":"Digest"}\n```')).toBe("Proposed a routine");
    expect(last("assistant", "Plain reply")).toBe("Plain reply");
  });

  it("shows your attached files by name, never the [file] marker", () => {
    expect(last("user", "What do the notes say?\n\n[file] inbox/psd3-notes.txt · Text · 128 B")).toBe("You: What do the notes say?");
    expect(last("user", "[file] inbox/psd3-notes.txt · Text · 128 B\n[file] inbox/chart.png · PNG image · 2 KB")).toBe("You: psd3-notes.txt, chart.png");
  });
});

describe("waiting on you (a reply that hands back: research 28 §5 item 1)", () => {
  const replied = (text: string, overrides: Partial<RosterThread> = {}) =>
    toRosterRow(bot("ana", { thread: thread({ id: "ana-home", latestRunCompletedAt: at("09:00"), lastVisitedAt: at("08:00"), lastMessage: { role: "assistant", text }, ...overrides }) }));

  it("marks a row whose Bot's last reply asks you, keeping its status and line", () => {
    const row = replied("I drafted it. Shall I send it?");
    expect(row.waitingOnYou).toBe(true);
    expect(row.status).toBe("unread");
    expect(row.statusLine).toBe("I drafted it. Shall I send it?");
  });

  it("never marks a plain reply, your own message, a card, a failure, work, or a marker reply", () => {
    expect(replied("Sent the digest.").waitingOnYou).toBe(false);
    expect(replied("Should I?", { lastMessage: { role: "user", text: "Should I?" } }).waitingOnYou).toBe(false);
    expect(replied("Shall I send it?", { pendingRuntimeRequest: { id: "r1", kind: "command" } }).waitingOnYou).toBe(false);
    expect(replied("Shall I send it?", { status: "running" }).waitingOnYou).toBe(false);
    expect(replied("Shall I send it?", { status: "failed", lastError: "boom" }).waitingOnYou).toBe(false);
    expect(replied("[SILENT] nothing new, let me know if you need more").waitingOnYou).toBe(false);
    expect(toRosterRow(bot("ana", { thread: null })).waitingOnYou).toBe(false);
  });
});

describe("railRows", () => {
  it("puts the pins first in pin order, then the rest in the roster's order", () => {
    const view = buildRosterView(
      [
        bot("alpha", { section: "Work" }),
        bot("bravo", { pinned: true, section: "Work" }),
        bot("charlie"),
        bot("delta", { pinned: true }),
      ],
      { sectionOrder: ["Work"], pinOrder: ["delta", "bravo"] },
    );
    expect(view.order.map((row) => row.slug)).toEqual(["bravo", "alpha", "delta", "charlie"]);
    expect(railRows(view).map((row) => row.slug)).toEqual(["delta", "bravo", "alpha", "charlie"]);
  });
});

describe("a row while this page can't reach the computer", () => {
  const away = { unreachable: true } as const;
  it("says no Bot is at work: no Working, no Thinking, no Waiting on results, no Stop", () => {
    for (const shell of [{ status: "running" as const, activeRunId: "run-1" }, { status: "queued" as const }, { status: "idle" as const, activityRunStatus: "running" as const, activeRunId: "run-1" }, { status: "waiting" as const, backgroundTasks: 1 }]) {
      const live = toRosterRow(bot("ana", { thread: thread({ ...shell, lastMessage: { role: "assistant", text: "Here is the plan", fromUser: false } }) }));
      expect(live.status).toBe("working");
      const row = toRosterRow(bot("ana", { thread: thread({ ...shell, lastMessage: { role: "assistant", text: "Here is the plan", fromUser: false } }) }), away);
      expect(row.status, JSON.stringify(shell)).toBe("idle");
      expect(row.statusLine).toBe("Here is the plan");
      expect(row.stoppable).toBe(false);
    }
  });

  it("keeps what is still true: a card that needs you, a failure, news since you last looked", () => {
    const card = toRosterRow(bot("ana", { thread: thread({ status: "running", activeRunId: "r", pendingRuntimeRequest: { id: "q", kind: "user_input" } }) }), away);
    expect([card.status, card.statusLine, card.unread]).toEqual(["needs-you", "Has a question", true]);
    const failed = toRosterRow(bot("ana", { thread: thread({ status: "failed", lastError: "boom", latestRunCompletedAt: at("09:00") }) }), away);
    expect(failed.status).toBe("error");
    // At work, with an earlier reply you have not seen: the row says what it says at rest, Done and unread.
    const news = toRosterRow(bot("ana", { thread: thread({ status: "running", activeRunId: "r", latestRunCompletedAt: at("09:00"), lastVisitedAt: at("08:00") }) }), away);
    expect([news.status, news.unread]).toEqual([rosterStatus(deriveAttention(thread({ latestRunCompletedAt: at("09:00"), lastVisitedAt: at("08:00") }))), true]);
  });

  it("never says No messages yet for a chat that was at work (its preview predates the run)", () => {
    const row = toRosterRow(bot("ana", { thread: thread({ status: "running", activeRunId: "r", lastMessage: null }) }), away);
    expect(row.statusLine).toBe("");
    expect(toRosterRow(bot("ana", { thread: thread({ lastMessage: null }) }), away).statusLine).toBe("No messages yet");
  });

  it("says Working again when the computer is back", () => {
    const shell = thread({ status: "running", activeRunId: "r" });
    expect(toRosterRow(bot("ana", { thread: shell }), away).statusLine).not.toBe("Working…");
    expect(toRosterRow(bot("ana", { thread: shell }), { unreachable: false }).statusLine).toBe("Working…");
    expect(buildRosterView([bot("ana", { thread: shell })], { unreachable: true }).sections.flatMap((section) => section.rows).map((row) => row.status)).toEqual(["idle"]);
  });
});

describe("deriveAttention while unreachable", () => {
  it("turns only work into rest; everything else is as it was", () => {
    const cases: Array<Partial<RosterThread>> = [
      { status: "running" },
      { status: "starting" },
      { status: "waiting", backgroundTasks: 2 },
      { status: "failed", lastError: "x" },
      { pendingRuntimeRequest: { id: "r", kind: "command" } },
      { latestRunCompletedAt: at("09:00") },
      {},
    ];
    for (const overrides of cases) {
      const live = deriveAttention(thread(overrides));
      const away = deriveAttention(thread(overrides), { unreachable: true });
      if (live.state === "working" || live.state === "thinking") expect(away, JSON.stringify(overrides)).toEqual({ state: "idle", unread: false, label: "" });
      else expect(away, JSON.stringify(overrides)).toEqual(live);
    }
    expect(deriveAttention(thread({ status: "running", latestRunCompletedAt: at("09:00") }), { unreachable: true })).toEqual({ state: "done", unread: true, label: "Done" });
  });
});
