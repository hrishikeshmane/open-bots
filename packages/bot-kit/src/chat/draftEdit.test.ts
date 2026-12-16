// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { replayThreadChat, replayThreadChatSteps } from "@open-bots/t3-adapter/fixtures";
import type { ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { connectorTool } from "./connectors.ts";
import { draftEditable, editedFields, EDIT_BODY_KEYS, EDIT_SUBJECT_KEYS } from "./draftEdit.ts";
import { createBotFeedDeriver } from "./feed.ts";
import type { BotFeedRow } from "./feedRows.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
const fake = (name: string) => (JSON.parse(fs.readFileSync(path.join(repo, "packages/fake-agent/fixtures", `${name}.json`), "utf8")) as { stream: unknown[] }).stream;
const send = connectorTool("mcp__connectors__gmail_users_messages_send")!;
const github = connectorTool("mcp__connectors__github_repos_create_or_update_file_contents")!;
const LILET = { userId: "me", to: "Lilet Park <lilet.park@northwind.example>", cc: "ops@example.com", subject: "Re: Q4 renewal", body: "Hi Lilet, happy to sign this week." };

describe("draftEditable", () => {
  it("an email: its subject, then its body; never a destination", () => {
    const editable = draftEditable(send, { kind: "object", value: LILET }, { email: true })!;
    expect(editable.tool).toBe("gmail_users_messages_send");
    expect(editable.input).toBe(LILET);
    expect(editable.fields).toEqual([
      { key: "subject", label: "Subject", value: "Re: Q4 renewal", multiline: false },
      { key: "body", label: "Message", value: LILET.body, multiline: true },
    ]);
    expect(editable.fields.map((field) => field.key)).not.toContain("to");
  });

  it("a post or a write: its text only (no subject)", () => {
    const post = draftEditable(connectorTool("mcp__connectors__slack_chat_post_message")!, { kind: "object", value: { channel: "C07TEAM01", text: "Standup moved to 10." } }, { email: false })!;
    expect(post.fields).toEqual([{ key: "text", label: "Text", value: "Standup moved to 10.", multiline: true }]);
    const page = draftEditable(connectorTool("mcp__connectors__notion_pages_update")!, { kind: "object", value: { page_id: "p1", title: "Plan", markdown: "# Plan\n\n- ship" } }, { email: false })!;
    expect(page.fields.map((field) => field.key)).toEqual(["markdown"]);
  });

  it("no editing for a preview, Gmail's raw message, a joined list, base64 file content or no body", () => {
    expect(draftEditable(send, { kind: "truncated", preview: "{…" } as never, { email: true })).toBeNull();
    expect(draftEditable(send, { kind: "object", value: { userId: "me", raw: "VG86IGxpbGV0QG5vcnRod2luZC5leGFtcGxl" } }, { email: true })).toBeNull();
    expect(draftEditable(send, { kind: "object", value: { to: "a@example.com", text: ["one", "two"] } }, { email: true })).toBeNull();
    expect(draftEditable(github, { kind: "object", value: { owner: "o", repo: "r", path: "README.md", message: "", content: "SGVsbG8sIHdvcmxkIQo=" } }, { email: false })).toBeNull();
    expect(draftEditable(send, { kind: "object", value: { to: "a@example.com", subject: "Only a subject" } }, { email: true })).toBeNull();
    // A plain-text file's content is words: editable.
    expect(draftEditable(github, { kind: "object", value: { owner: "o", repo: "r", path: "notes.md", content: "Ship it on Friday." } }, { email: false })?.fields[0]?.key).toBe("content");
  });

  it("editedFields keeps only what differs", () => {
    const editable = draftEditable(send, { kind: "object", value: LILET }, { email: true })!;
    expect(editedFields(editable, { subject: LILET.subject, body: "Hi Lilet, we sign today." })).toEqual({ body: "Hi Lilet, we sign today." });
    expect(editedFields(editable, { subject: LILET.subject, body: LILET.body })).toEqual({});
  });

  it("every field it offers is one the adapter accepts (connectors-mcp EDITABLE_FIELDS)", () => {
    const source = fs.readFileSync(path.join(repo, "packages/connectors-mcp/src/edits.ts"), "utf8");
    const listed = /EDITABLE_FIELDS: readonly string\[\] = Object\.freeze\(\[([^\]]+)\]\)/.exec(source)?.[1];
    const adapter = new Set([...(listed ?? "").matchAll(/"([a-z_]+)"/g)].map((match) => match[1]!));
    expect(adapter.size).toBeGreaterThan(0);
    for (const key of [...EDIT_BODY_KEYS, ...EDIT_SUBJECT_KEYS]) expect(adapter.has(key), key).toBe(true);
    for (const destination of ["to", "cc", "bcc", "channel", "recipient", "path", "repo", "raw"]) expect(adapter.has(destination), destination).toBe(false);
  });
});

describe("feed: editable cards", () => {
  const rows = (chat: ThreadChatView, extra = {}) => createBotFeedDeriver()(chat, { expandedRunIds: new Set(chat.runs.map((run) => run.id)), now: Date.parse("2026-10-14T12:00:00Z"), locale: "en-US", timeZone: "UTC", ...extra });
  const waiting = (name: string) => replayThreadChatSteps(fake(name)).find((chat) => chat.pending.approvals.some((approval) => approval.live))!;

  it("a waiting draft carries what may be edited; the email's subject and body", () => {
    const draft = rows(waiting("inbox-draft.send")).find((row): row is Extract<BotFeedRow, { kind: "draft" }> => row.kind === "draft")!;
    expect(draft.editable?.tool).toBe("gmail_users_messages_send");
    expect(draft.editable?.fields.map((field) => field.key)).toEqual(["subject", "body"]);
  });

  it("a connector write's approval card is editable; a command's is not", () => {
    const cards = rows(waiting("approval.allow")).filter((row): row is Extract<BotFeedRow, { kind: "approval" }> => row.kind === "approval");
    const note = cards.find((card) => card.connector);
    expect(note?.toolClass).toBe("write");
    // The app is named once, by its chip (`app`): no subtitle repeating it. Why it asked, in plain
    // words (never a tool class's name, "write", "outbound"), is in View full request.
    expect(note?.app?.label).toBe("Notes");
    expect(note?.subtitle).toBe("");
    expect(note?.request.why).toBe("Changes ask first.");
    expect(note?.editable ?? null).not.toBeNull();
    for (const card of cards.filter((card) => !card.connector)) expect(card.editable ?? null).toBeNull();
  });

  it("an edited send's line says so and shows the subject that went", () => {
    const chat = replayThreadChat(fake("inbox-draft.send"))!;
    const accepted = chat.requests.find((request) => request.decision === "accept")!;
    const plain = rows(chat).find((row): row is Extract<BotFeedRow, { kind: "outcome" }> => row.kind === "outcome" && row.icon === "sent")!;
    expect(plain.text).toBe("Sent to Lilet Park");
    const edited = rows(chat, { ownerEdits: new Map([[accepted.id, { subject: "Re: Q4 renewal (signed)", body: "Signed." }]]) }).find((row): row is Extract<BotFeedRow, { kind: "outcome" }> => row.kind === "outcome" && row.icon === "sent")!;
    expect(edited.text).toBe("Sent to Lilet Park, as you edited it");
    expect(edited.detail).toBe("Re: Q4 renewal (signed)");
  });
});
