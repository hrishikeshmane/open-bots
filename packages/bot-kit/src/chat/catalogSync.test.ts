/**
 * Chat fidelity (F5): the tool names the real connectors-mcp exposes are the ones the chat's
 * connector detector (`@open-bots/t3-adapter/policy`) recognizes, under the right app, and the
 * chat classifies them as connectors-mcp does: draft cards exactly for outbound tools.
 *
 * Catalogs come from the real `connectors-mcp` CLI over Executor-shaped apps (names as Executor's
 * OpenAPI router makes them: Gmail's 79 methods, Calendar, Slack, GitHub) and over the fake
 * Executor QA uses. With the Bot's rules manifest (what bot-web passes the feed), every class is
 * connectors-mcp's own. Without it (no launcher token), the name-only fallback cannot see the
 * backend's query/mutation kind, so it may differ, but never shows a draft card for a tool that
 * is not outbound.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { spawnSync } from "node:child_process";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
import * as os from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { connectorToolOf, isConnectorTool } from "@open-bots/t3-adapter/policy";
import { describe, expect, it } from "vite-plus/test";

import { classifyConnectorTool, connectorActionLabel, connectorCatalogFromManifest, connectorTool } from "./connectors.ts";
import { presentOutboundDraft } from "./drafts.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const connectors = path.join(here, "../../../connectors-mcp");
const CLI = path.join(connectors, "src/cli.ts");
const fixtureFile = (name: string) => path.join(connectors, "integration", name);

interface Listed {
  readonly apps: ReadonlyArray<{ readonly slug: string; readonly state: string; readonly tools: ReadonlyArray<{ readonly name: string; readonly qualifiedName: string; readonly appTool: string; readonly class: string }> }>;
}

const run = (args: ReadonlyArray<string>, cwd: string) => {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
};

/** What `connectors-mcp catalog` prints for a fake-backend fixture. */
const catalog = (fixture: string): Listed => JSON.parse(run(["catalog", "--backend", "fake", "--fixture", fixtureFile(fixture)], connectors)) as Listed;

/** The rules manifest `connectors-mcp rules` writes for a Bot granted every listed app (every class). */
function manifest(fixture: string, slugs: ReadonlyArray<string>): unknown {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-sync-"));
  try {
    const bot = path.join(root, "bot");
    fs.mkdirSync(bot);
    const apps = slugs.map((slug) => `${slug}:read+write+outbound+destructive+financial`).join(",");
    run(["rules", "--bot", "sync", "--apps", apps, "--backend", "fake", "--fixture", fixtureFile(fixture), "--audit-file", path.join(root, "audit.jsonl"), "--out", path.join(root, "bundle")], bot);
    return JSON.parse(fs.readFileSync(path.join(root, "bundle", "manifest.json"), "utf8"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const snake = (slug: string) => slug.replace(/[^a-z0-9]+/g, "_");
const SEND_INPUT = { kind: "object", value: { to: "pat@example.com", subject: "Hi", body: "hi" } } as const;

describe.each(["catalog-gmail.json", "fake-executor.json"])("connectors-mcp over %s", (fixture) => {
  const listed = catalog(fixture);
  const tools = listed.apps.flatMap((app) => app.tools.map((tool) => ({ ...tool, slug: app.slug })));
  const known = connectorCatalogFromManifest(manifest(fixture, listed.apps.filter((app) => app.state === "connected").map((app) => app.slug)));

  it("lists real tools, and Executor's generated Google names stay readable", () => {
    expect(tools.length).toBeGreaterThan(fixture === "catalog-gmail.json" ? 120 : 15);
    if (fixture === "catalog-gmail.json") {
      const send = tools.find((tool) => tool.appTool === "users.gmailUsersMessagesSend");
      expect(send?.name).toBe("gmail_users_messages_send");
      // Most names fit without a hash once the repeated service is dropped.
      expect(tools.filter((tool) => /_[0-9a-f]{8}$/.test(tool.name)).length).toBeLessThan(tools.length / 4);
    }
  });

  it("every exposed tool is a connector tool to the chat, under its app, in every spelling the CLIs use", () => {
    for (const tool of tools) {
      const ref = connectorToolOf(tool.qualifiedName);
      expect(ref, tool.qualifiedName).not.toBeNull();
      expect(ref!.name).toBe(tool.name);
      // Over-long names are cut and hashed by connectors-mcp; the app prefix always survives.
      expect(ref!.app, tool.qualifiedName).toBe(snake(tool.slug));
      expect(isConnectorTool(`connectors.${tool.name}`), tool.name).toBe(true);
      expect(isConnectorTool(tool.name, "mcp:connectors"), tool.name).toBe(true);
    }
  });

  it("with the Bot's rules manifest, the chat classifies every tool exactly as connectors-mcp, and drafts exactly the outbound ones", () => {
    expect(known.size).toBeGreaterThanOrEqual(tools.length);
    for (const tool of tools) {
      const connector = connectorTool(tool.qualifiedName, null, known)!;
      expect(classifyConnectorTool(connector), `${tool.qualifiedName} (${tool.appTool})`).toBe(tool.class);
      expect(presentOutboundDraft(tool.qualifiedName, SEND_INPUT, null, known) !== null, `${tool.qualifiedName} (${tool.class})`).toBe(tool.class === "outbound");
      // Labels come from the backend's own name, even when connectors-mcp hashed the MCP name.
      expect(connectorActionLabel(connector), tool.appTool).not.toMatch(/[0-9a-f]{8}/);
    }
  });

  it("without a manifest, the name-only fallback never drafts a tool that is not outbound", () => {
    const falseDrafts = tools.filter((tool) => tool.class !== "outbound" && presentOutboundDraft(tool.qualifiedName, SEND_INPUT) !== null).map((tool) => `${tool.qualifiedName} (${tool.appTool}: ${tool.class})`);
    expect(falseDrafts).toEqual([]);
    // Where it differs, it shows an approval card instead (only the backend knows query from
    // mutation, and a cut name has lost words): e.g. Gmail's `users.settings.delegates.create` or
    // Slack's `conversations.join` are outbound to connectors-mcp and an approval card here.
  });

  it("the plain unhashed sends, posts and invites get drafts even without a manifest", () => {
    for (const appTool of ["users.gmailUsersMessagesSend", "users.gmailUsersDraftsSend", "chat.postMessage", "conversations.invite", "events.insert", "issues.createComment", "users.messages.send"]) {
      const tool = tools.find((candidate) => candidate.appTool === appTool);
      if (tool === undefined) continue;
      expect(tool.class, appTool).toBe("outbound");
      expect(presentOutboundDraft(tool.qualifiedName, SEND_INPUT), appTool).not.toBeNull();
    }
  });
});
