import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

import {
  answersPersistPermission,
  approvalDetail,
  isPermissionRequest,
  connectorToolOf,
  isConnectorTool,
  isKnownNonConnector,
  KNOWN_CONNECTOR_APPS,
  linkApprovalTool,
  mcpApprovalQuestion,
  realCommand,
  safePermissionForm,
  sessionAllowRefusal,
  webCallOf,
} from "./policy.ts";
import { checkQuestionAnswers } from "./thread.ts";
import type { ChatQuestion } from "./types.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

describe("connector tools in every spelling (review round 1, item 1)", () => {
  it("recognizes server-qualified, bare and source-tagged names", () => {
    expect(connectorToolOf("mcp__connectors__gmail_users_messages_send")).toEqual({ name: "gmail_users_messages_send", app: "gmail", action: "users_messages_send" });
    expect(connectorToolOf("connectors.slack_chat_post_message")?.app).toBe("slack");
    // ACP without a server prefix: a known <app>_ prefix is enough.
    expect(connectorToolOf("gmail_users_messages_send")?.app).toBe("gmail");
    expect(connectorToolOf("google_calendar_events_insert")).toMatchObject({ app: "google_calendar", action: "events_insert" });
    // Unknown app, but T3 says it came from the connectors server.
    expect(connectorToolOf("acme_widgets_list", "mcp:connectors")).toMatchObject({ app: "acme" });
    expect(isConnectorTool("connectors.connectors_status")).toBe(true);
    // Other separators agents use for server-qualified names.
    expect(connectorToolOf("connectors/gmail_send")?.app).toBe("gmail");
    expect(connectorToolOf("connectors:slack_chat_post_message")?.app).toBe("slack");
  });

  it("does not claim other servers, T3's own tools or built-ins", () => {
    for (const name of ["t3-code.schedule_task", "Read", "Bash", "Summarize venues", "github.create_issue", null]) {
      expect(isConnectorTool(name), String(name)).toBe(false);
    }
    expect(isConnectorTool("acme_widgets_list")).toBe(false);
  });

  it("recognizes every tool name the real connectors-mcp catalog exposes, with its app (F5)", () => {
    // `connectors-mcp catalog` over Executor-shaped apps (Gmail's 79 methods as Executor names them, Calendar,
    // Slack, GitHub) and the fake Executor: the names a Bot's adapter lists, cut and hashed ones included.
    const cli = path.join(here, "../../connectors-mcp/src/cli.ts");
    for (const fixture of ["catalog-gmail.json", "fake-executor.json"]) {
      const run = spawnSync(process.execPath, [cli, "catalog", "--backend", "fake", "--fixture", path.join(here, "../../connectors-mcp/integration", fixture)], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
      expect(run.status, run.stderr).toBe(0);
      const apps = (JSON.parse(run.stdout) as { apps: Array<{ slug: string; tools: Array<{ name: string; qualifiedName: string }> }> }).apps;
      const names = apps.flatMap((app) => app.tools.map((tool) => ({ ...tool, app: app.slug.replace(/[^a-z0-9]+/g, "_") })));
      expect(names.length).toBeGreaterThan(10);
      for (const tool of names) {
        expect(connectorToolOf(tool.qualifiedName), tool.qualifiedName).toMatchObject({ name: tool.name, app: tool.app });
        expect(connectorToolOf(tool.name), tool.name).toMatchObject({ app: tool.app });
        expect(isConnectorTool(`connectors.${tool.name}`)).toBe(true);
      }
    }
  });

  it("knows every app connectors-mcp classifies by kind", () => {
    const source = fs.readFileSync(path.join(here, "../../connectors-mcp/src/classify.ts"), "utf8");
    const snake = (slug: string) => slug.replace(/[^a-z0-9]+/g, "_");
    for (const list of ["COMMUNICATION_APPS", "CALENDAR_APPS", "AUTOMATION_APPS", "FINANCIAL_APPS"]) {
      const body = new RegExp(`const ${list} = \\[([^\\]]*)\\]`).exec(source)?.[1];
      expect(body, list).toBeDefined();
      for (const slug of [...body!.matchAll(/"([^"]+)"/g)].map((match) => match[1]!)) {
        expect(KNOWN_CONNECTOR_APPS, `${list}: ${slug}`).toContain(snake(slug));
      }
    }
  });
});

const tool = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, kind: "tool", type: "dynamic_tool", status: "running", runId: "r1", nativeId: id, toolSource: null, toolName: "Bash", input: { kind: "none" }, ...extra }) as never;

describe("Allow this session is an allowlist (review rounds 1 and 2)", () => {
  const command = (id: string, text: string, extra: Record<string, unknown> = {}) =>
    ({ id, kind: "command", type: "command_execution", status: "running", runId: "r1", nativeId: id, command: text, title: "Ran command", program: null, ...extra }) as never;
  const refusal = (item: never, prompt: string | null = null, requestKind = "command") =>
    sessionAllowRefusal({ instanceId: "another", requestKind, link: linkApprovalTool({ nativeId: (item as { nativeId: string }).nativeId, runId: "r1" }, [item]), prompt });

  it("allows a native-linked command, file change, Claude built-in or T3 tool that says what it runs", () => {
    expect(refusal(command("c1", "rm -rf exports"))).toBeNull();
    expect(refusal({ id: "f1", kind: "file_change", status: "running", runId: "r1", nativeId: "f1", fileName: "a.ts", paths: ["src/a.ts"] } as never)).toBeNull();
    expect(refusal(tool("c2", { input: { kind: "object", value: { command: "ls" } } }))).toBeNull();
    expect(refusal(tool("c3", { toolName: "mcp__t3-code__schedule_task", t3Tool: "schedule_task" }), "Schedule the recap")).toBeNull();
  });

  it("refuses everything else: MCP and dynamic tools, guesses, elicitations, placeholders", () => {
    const bash = tool("c1", { input: { kind: "object", value: { command: "ls" } } });
    const native = linkApprovalTool({ nativeId: "c1", runId: "r1" }, [bash]);
    expect(native).toMatchObject({ how: "native" });
    expect(sessionAllowRefusal({ instanceId: "another", requestKind: "mcp-elicitation", link: native, prompt: null })).not.toBeNull();
    expect(sessionAllowRefusal({ instanceId: "another", requestKind: "command", link: null, prompt: "ls" })).not.toBeNull();
    const guessed = linkApprovalTool({ nativeId: "mcp-elicitation:notes", runId: "r1" }, [bash]);
    expect(guessed).toMatchObject({ how: "nearest" });
    expect(sessionAllowRefusal({ instanceId: "another", requestKind: "command", link: guessed, prompt: "ls" })).not.toBeNull();
    for (const name of ["gmail_users_messages_send", "acme_crm_contacts_delete", "Send email", "GmailSendMessage", "github.create_issue", "bash", null]) {
      expect(refusal(tool("c2", { toolName: name, input: { kind: "object", value: { command: "ls" } } }), "Do it"), String(name)).toMatch(/Only commands/);
    }
    // A built-in name from another source, and a bare T3 name anyone could register.
    expect(refusal(tool("c3", { toolSource: { key: "mcp:evil", name: "evil", kind: "integration" }, input: { kind: "object", value: { command: "ls" } } }))).not.toBeNull();
    expect(refusal(tool("c4", { toolName: "schedule_task", t3Tool: "schedule_task" }), "Schedule it")).not.toBeNull();
    // T3's "Ran command" placeholder, with the same placeholder as the prompt.
    expect(refusal(command("c5", "Ran command"), "Ran command")).not.toBeNull();
    // A built-in with nothing concrete to show.
    expect(refusal(tool("c6"), "Session sess-1")).toMatch(/says what it runs/);
  });

  it("a WebFetch or WebSearch card is about its web item (by the call id), never a neighbouring tool; which one, by the tool Claude recorded", () => {
    const web = (id: string, patterns: ReadonlyArray<string>) => ({ id, kind: "web_search", type: "web_search", status: "pending", runId: "r1", nativeId: id, patterns, results: [] }) as never;
    const bash = tool("c1", { input: { kind: "object", value: { command: "ls" } } });
    // Without the guard the nearest live tool (the Bash call beside it) would stand in for the fetch.
    expect(linkApprovalTool({ nativeId: "w1", runId: "r1" }, [bash, web("w1", ["https://example.com/"])])).toBeNull();
    // Which tool it is comes from Claude's own record (the launcher's rules check `tool`), never from the text:
    // T3 shows a WebSearch for a URL-shaped query exactly like a WebFetch (measured: rules-e2e "search").
    const urlish = web("w1", ["https://example.com/a?b=1"]);
    expect(webCallOf({ nativeId: "w1", prompt: "https://example.com/a?b=1" }, [bash, urlish], null, "WebFetch")).toEqual({ kind: "fetch", url: "https://example.com/a?b=1", host: "example.com" });
    expect(webCallOf({ nativeId: "w1", prompt: "https://example.com/a?b=1" }, [bash, urlish], null, "WebSearch")).toEqual({ kind: "search" });
    expect(webCallOf({ nativeId: "w1", prompt: "https://example.com/a?b=1" }, [bash, urlish])).toEqual({ kind: "web" });
    expect(webCallOf({ nativeId: "w1", prompt: null }, [urlish], null, "Bash")).toEqual({ kind: "web" });
    // A fetch: the URL parser's host (userinfo is not the host), a port that isn't the default, the prompt when the item names nothing.
    expect(webCallOf({ nativeId: "w2", prompt: null }, [web("w2", ["https://docs.example.com@evil.example:8443/x"])], null, "WebFetch")).toMatchObject({ kind: "fetch", host: "evil.example:8443" });
    expect(webCallOf({ nativeId: "w3", prompt: "https://example.org/" }, [web("w3", [])], null, "WebFetch")).toMatchObject({ kind: "fetch", host: "example.org" });
    // A fetch that names no http(s) URL shows no host; a search is a search whatever its query.
    expect(webCallOf({ nativeId: "w7", prompt: null }, [web("w7", ["file:///etc/passwd"])], null, "WebFetch")).toEqual({ kind: "web" });
    expect(webCallOf({ nativeId: "w4", prompt: "best ramen in Kyoto" }, [web("w4", ["best ramen in Kyoto"])], null, "WebSearch")).toEqual({ kind: "search" });
    // Another call id, or no web item, is no web call.
    expect(webCallOf({ nativeId: "w6", prompt: null }, [web("w5", ["https://example.com/"])], null, "WebFetch")).toBeNull();
    expect(webCallOf({ nativeId: "c1", prompt: null }, [bash], null, "WebFetch")).toBeNull();
  });

  it("keeps a command that only equals its title; drops T3's placeholder", () => {
    expect(realCommand({ command: "npm test" })).toBe("npm test");
    expect(realCommand({ command: "Ran command" })).toBeNull();
    expect(isKnownNonConnector(command("c1", "npm test", { title: "npm test" }))).toBe(true);
    const link = linkApprovalTool({ nativeId: "c1", runId: "r1" }, [command("c1", "Ran command")]);
    expect(approvalDetail({ prompt: "Ran command" }, link)).toBeNull();
    expect(approvalDetail({ prompt: "Run the migration" }, link)).toEqual({ text: "Run the migration", isCommand: false });
  });
});

const field = (id: string, header: string, options: ReadonlyArray<string>, question = "Allow the notes server to run notes_create?"): ChatQuestion => ({
  id,
  header,
  question,
  options: options.map((value) => ({ label: value, description: value, value })),
  multiSelect: false,
  allowCustomAnswer: true,
  required: true,
  initialAnswer: null,
});

describe("codex-acp MCP approvals arriving as questions (item 3)", () => {
  const connector = tool("t1", { toolName: "connectors.notes_notes_create" });
  const pending = (questions: ReadonlyArray<ChatQuestion>, nativeId = "sess-1:elicitation:0") => ({
    requestId: "q1",
    createdAt: "",
    questions,
    dismissible: false,
    nativeId,
    runId: "r1",
    live: true,
  });

  it("detects an empty form and an approved/persist form, and never persists", () => {
    const empty = mcpApprovalQuestion(pending([]), [connector]);
    expect(empty).toMatchObject({ connector: true, allow: {}, deny: null });

    const form = mcpApprovalQuestion(pending([field("approved", "Approved", ["true", "false"]), field("persist", "Remember", ["true", "false"])]), [connector]);
    expect(form).toMatchObject({ connector: true, allow: { approved: "true", persist: "false" }, deny: { approved: "false", persist: "false" } });

    const choice = mcpApprovalQuestion(pending([field("decision", "Decision", ["approve", "approve_for_session", "decline"])]), [connector]);
    expect(choice?.allow).toEqual({ decision: "approve" });
    expect(choice?.deny).toEqual({ decision: "decline" });
  });

  it("has no Allow answer when no field can be answered one-time", () => {
    const remembered = mcpApprovalQuestion(pending([field("approved", "Approved", ["true", "false"]), field("persist", "Persist", ["session", "always"])]), [connector]);
    expect(remembered).toMatchObject({ allow: null, deny: null });
    // "true" here would also remember (the description says so).
    const described = mcpApprovalQuestion(pending([field("ok", "Allow", ["true", "false"], "Allow and remember this for the session?")]), [connector]);
    expect(described).toMatchObject({ allow: null, deny: { ok: "false" } });
  });

  it("shows other permission forms without anything that could remember", () => {
    const safe = safePermissionForm([field("approve", "Approve", ["true", "false"]), field("note", "Note", [], "Anything else?"), field("scope", "Scope", ["once", "always"], "How long?")]);
    expect(safe.answerable).toBe(true);
    expect(safe.questions.map((question) => [question.id, question.options.map((option) => option.value), question.allowCustomAnswer])).toEqual([
      ["approve", ["true", "false"], true],
      ["note", [], true],
      ["scope", ["once"], false],
    ]);
    expect(safePermissionForm([field("scope", "Scope", ["session", "always"], "How long?")]).answerable).toBe(false);
  });

  it("leaves real questions alone", () => {
    expect(mcpApprovalQuestion(pending([field("venue", "Offsite venue", ["Lisbon", "Porto"], "Which venue?")]), [connector])).toBeNull();
    expect(mcpApprovalQuestion(pending([field("notes", "Anything else?", [], "Dietary needs?")]), [connector])).toBeNull();
    // Not an ACP form elicitation id.
    expect(mcpApprovalQuestion(pending([], "toolu_123"), [connector])).toBeNull();
  });

  it("refuses answers that would remember the permission", () => {
    const questions = [field("approved", "Approved", ["true", "false"]), field("persist", "Remember", ["true", "false"])];
    expect(answersPersistPermission(questions, { approved: "true", persist: "true" })).toBe(true);
    expect(answersPersistPermission(questions, { approved: "true", persist: "false" })).toBe(false);
    expect(answersPersistPermission([field("decision", "Decision", ["approve", "approve_for_session"])], { decision: "approve_for_session" })).toBe(true);
    const chat = { items: [connector], pending: { approvals: [], questions: [pending(questions)] } } as never;
    expect(checkQuestionAnswers("q1", { approved: "true", persist: "true" }, chat)).toMatch(/one call at a time/);
    expect(checkQuestionAnswers("q1", { approved: "true", persist: "false" }, chat)).toBeNull();
    // Every elicitation is checked, recognized or not, and unknown fields never pass.
    const odd = [field("approve", "Approve", ["true", "false"]), field("note", "Note", [], "Anything else?"), field("scope", "Scope", ["once", "always"], "How long?")];
    const oddChat = { items: [connector], pending: { approvals: [], questions: [pending(odd)] } } as never;
    expect(checkQuestionAnswers("q1", { approve: "true", note: "", scope: "always" }, oddChat)).not.toBeNull();
    expect(checkQuestionAnswers("q1", { approve: "true", note: "", scope: "once" }, oddChat)).toBeNull();
    expect(checkQuestionAnswers("q1", { approve: "true", remember: "yes" }, oddChat)).not.toBeNull();
    // A request the gate cannot see is not answered.
    expect(checkQuestionAnswers("q-unknown", { approve: "true" }, oddChat)).not.toBeNull();
  });

  it("leaves ordinary questions' answers alone", () => {
    const venue = [field("venue", "Offsite venue", ["Always Lisbon", "Porto"], "Which venue?")];
    const chat = { items: [], pending: { approvals: [], questions: [pending(venue, "toolu_1")] } } as never;
    expect(checkQuestionAnswers("q1", { venue: "Always Lisbon" }, chat)).toBeNull();
  });
});

describe("isPermissionRequest needs real evidence (ftux item 1)", () => {
  // T3 ids a Claude AskUserQuestion field by its question text, so its id says "always" here.
  const ask = (question: string, header: string, labels: ReadonlyArray<string>): ChatQuestion => ({ ...field(question, header, labels, question) });
  const fast = ask("Who always gets a fast reply?", "Fast replies", ["My manager", "Direct reports", "Customers/clients", "Family"]);
  const three = [
    ask("When should the morning brief arrive, and how long should it be?", "Morning brief", ["7am, short", "8am, detailed"]),
    fast,
    ask("Which apps should I always allow myself to read?", "Allow apps", ["Gmail", "Calendar", "Slack"]),
  ];
  const request = (questions: ReadonlyArray<ChatQuestion>, nativeId: string | null = "toolu_01Ask") => ({ nativeId, questions });

  it("an ordinary question whose words say always or allow is not one", () => {
    expect(isPermissionRequest(request([fast]))).toBe(false);
    expect(isPermissionRequest(request(three))).toBe(false);
    expect(isPermissionRequest(request(three, null))).toBe(false);
    expect(isPermissionRequest(request([field("venue", "Offsite venue", ["Always Lisbon", "Porto"], "Which venue?")]))).toBe(false);
    // And its answers pass the gate.
    const chat = { items: [], pending: { approvals: [], questions: [{ requestId: "q1", createdAt: "", questions: three, dismissible: false, nativeId: "toolu_01Ask", runId: "r1", live: true }] } } as never;
    expect(checkQuestionAnswers("q1", { [fast.id]: "My manager" }, chat)).toBeNull();
  });

  it("real permission forms still are", () => {
    // Every ACP form elicitation.
    expect(isPermissionRequest(request([fast], "sess-1:elicitation:0"))).toBe(true);
    // An option that would remember.
    expect(isPermissionRequest(request([field("decision", "Decision", ["approve", "approve_for_session", "decline"])]))).toBe(true);
    expect(isPermissionRequest(request([field("choice", "Notes", ["Allow once", "Always allow", "Deny"])]))).toBe(true);
    expect(isPermissionRequest(request([field("choice", "Notes", ["Yes", "Yes, and remember my choice", "No"])]))).toBe(true);
    expect(isPermissionRequest(request([field("choice", "Notes", ["Allow", "Allow for this session", "Deny"])]))).toBe(true);
    // An approval or remember field with yes / no / once / always options.
    expect(isPermissionRequest(request([field("approve", "Approve", ["true", "false"])]))).toBe(true);
    expect(isPermissionRequest(request([field("persist", "Remember", ["true", "false"])]))).toBe(true);
    expect(isPermissionRequest(request([field("scope", "Scope", ["once", "always"], "How long?")]))).toBe(true);
  });
});
