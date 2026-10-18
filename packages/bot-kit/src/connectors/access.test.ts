import { describe, expect, it } from "vite-plus/test";

import type { ConnectorAllowlist, ConnectorsOverview } from "../control/index.ts";
import { accessWords, botAccess, botAccessFromOverview, classLabel, classVerb, grantAccount } from "./access.ts";
import { CLASS_LABEL } from "./index.ts";

const allowlist = (...apps: ConnectorAllowlist["apps"]): ConnectorAllowlist => ({ version: 1, apps });

describe("botAccess (the Can access line)", () => {
  it("says what each app may do: reads freely, and every class beyond reading asks first", () => {
    const access = botAccess({
      allowlist: allowlist({ slug: "gmail", classes: ["read", "write", "outbound"] }, { slug: "slack", classes: ["read"] }),
    });
    expect(access.state).toBe("apps");
    expect(access.line).toBe("Can access: Gmail (reads freely; asks before changing or sending) · Slack (reads freely)");
    expect(access.compact).toBe("Gmail · Slack");
    expect(access.apps.map((app) => app.connected)).toEqual([null, null]);
  });

  it("names every asked class, with each kind's verb, least to most consequential", () => {
    expect(accessWords(["read"], "email")).toEqual(["reads freely"]);
    // Drafts and label changes ask too (write is a non-read class).
    expect(accessWords(["read", "write"], "email")).toEqual(["reads freely", "asks before changing"]);
    expect(accessWords(["read", "outbound"], "chat")).toEqual(["reads freely", "asks before posting"]);
    expect(accessWords(["read", "write", "outbound"], "calendar")).toEqual(["reads freely", "asks before changing or inviting"]);
    expect(accessWords(["read", "outbound", "destructive"], "code")).toEqual(["reads freely", "asks before posting or deleting"]);
    expect(accessWords(["read", "write", "outbound", "destructive"], "email")).toEqual(["reads freely", "asks before changing, sending or deleting"]);
    expect(accessWords(["read", "destructive"], "docs")).toEqual(["reads freely", "asks before deleting"]);
    // Exactly as granted (code review 8): no read granted, no "reads freely"; classes come out in order.
    expect(accessWords(["outbound", "write"], "email")).toEqual(["asks before changing or sending"]);
    expect(botAccess({ allowlist: allowlist({ slug: "gmail", classes: ["outbound"] }) }).line).toBe("Can access: Gmail (asks before sending)");
  });

  it("chips and the line speak one vocabulary (Fable r1: no \"Write · Send and share\" beside \"asks before changing\")", () => {
    expect((["read", "write", "outbound", "destructive", "financial"] as const).map((cls) => classLabel(cls))).toEqual(["Read", "Change", "Send", "Delete", "Move money"]);
    expect(CLASS_LABEL).toEqual({ read: "Read", write: "Change", outbound: "Send", destructive: "Delete", financial: "Move money" });
    expect(classLabel("outbound", "chat")).toBe("Post");
    expect(classLabel("outbound", "calendar")).toBe("Invite");
    expect(classLabel("outbound", "docs")).toBe("Share");
    // Each chip's verb is the line's: Change → changing, Post → posting.
    for (const kind of ["email", "chat", "calendar", "docs", "code"] as const) {
      const line = accessWords(["read", "write", "outbound", "destructive"], kind).join("; ");
      for (const cls of ["write", "outbound", "destructive"] as const) expect(line).toContain(classVerb(cls, kind)[1]);
    }
  });

  it("names moving money as off for now, never drops it, and lists each app once", () => {
    const access = botAccess({ allowlist: allowlist({ slug: "stripe", classes: ["read", "financial"] }, { slug: "stripe", classes: ["read", "write"] }) });
    expect(access.line).toBe("Can access: Stripe (reads freely; move money: off for now)");
    expect(access.apps).toHaveLength(1);
  });

  it("writes No apps when there are none", () => {
    expect(botAccess({ allowlist: null })).toMatchObject({ state: "none", line: "No apps", compact: "No apps" });
    expect(botAccess({ allowlist: allowlist() }).line).toBe("No apps");
  });

  it("writes Apps paused while the launcher keeps them off", () => {
    const grant = allowlist({ slug: "gmail", classes: ["read", "outbound"] });
    expect(botAccess({ allowlist: grant, paused: "sandbox" })).toMatchObject({ state: "paused", line: "Apps paused: sandbox off", compact: "Apps paused" });
    expect(botAccess({ allowlist: grant, paused: "mcp_json_changed" }).line).toBe("Apps paused: .mcp.json edited");
    expect(botAccess({ allowlist: grant, installed: false }).line).toBe("Apps paused: not installed");
    // An older launcher without `paused`: the policy says acting grants are off, and this one acts.
    expect(botAccess({ allowlist: grant, policy: { nonReadAllowed: false } }).line).toBe("Apps paused: sandbox off");
    // A read-only grant runs without the sandbox.
    expect(botAccess({ allowlist: allowlist({ slug: "gmail", classes: ["read"] }), policy: { nonReadAllowed: false } }).line).toBe("Can access: Gmail (reads freely)");
  });

  it("names apps as Executor does and says when one is not connected yet", () => {
    const access = botAccess({
      allowlist: allowlist({ slug: "google-calendar", classes: ["read", "outbound"] }, { slug: "gmail", classes: ["read"] }),
      catalog: [
        { slug: "google-calendar", name: "Google Calendar", state: "connected" },
        { slug: "gmail", name: "Gmail", state: "not_connected" },
      ],
    });
    // Not connected, nothing runs: no "reads freely" for it.
    expect(access.line).toBe("Can access: Google Calendar (reads freely; asks before inviting) · Gmail (not connected)");
    expect(access.apps.map((app) => app.connected)).toEqual([true, false]);
  });

  it("keeps the compact form short", () => {
    const four = allowlist(...["gmail", "slack", "github", "notion"].map((slug) => ({ slug, classes: ["read"] as const })));
    expect(botAccess({ allowlist: four }).compact).toBe("Gmail · Slack +2");
    // The phone pill's half: the first app and a count.
    expect(botAccess({ allowlist: four }).short).toBe("Gmail +3");
    expect(botAccess({ allowlist: allowlist({ slug: "gmail", classes: ["read"] }) }).short).toBe("Gmail");
    const three = allowlist(...["gmail", "slack", "github"].map((slug) => ({ slug, classes: ["read"] as const })));
    expect(botAccess({ allowlist: three }).compact).toBe("Gmail · Slack · GitHub");
  });

  it("names the account a draft goes out as: pinned, the only one, or Executor's pick", () => {
    const account = (id: string, label: string) => ({ requirement: "gmail", id, label, method: "oauth" });
    const catalog = [
      { slug: "gmail", accounts: [account("acc_work", "pat@example.com"), account("acc_home", "pat@gmail.com")] },
      { slug: "google-calendar", accounts: [account("acc_work", "pat@example.com")] },
      { slug: "slack", accounts: [] },
    ];
    const grants = allowlist({ slug: "gmail", account: "acc_home", classes: ["read", "outbound"] }, { slug: "google-calendar", classes: ["read"] });
    expect(grantAccount(grants, catalog, "gmail")).toEqual({ account: "pat@gmail.com", accounts: 1 });
    expect(grantAccount(grants, catalog, "google_calendar")).toEqual({ account: "pat@example.com", accounts: 1 });
    expect(grantAccount(allowlist({ slug: "gmail", classes: ["read"] }), catalog, "gmail")).toEqual({ account: null, accounts: 2 });
    expect(grantAccount(grants, catalog, "slack")).toEqual({ account: null, accounts: 0 });
    expect(grantAccount(null, null, "gmail")).toEqual({ account: null, accounts: 0 });
  });

  it("reads one Bot from the launcher's overview", () => {
    const overview: ConnectorsOverview = {
      bots: [
        { botId: "chief", allowlist: allowlist({ slug: "gmail", classes: ["read", "outbound"] }), installed: true, snapshot: "s", installedAt: null, problem: null, paused: null },
        { botId: "paused", allowlist: allowlist({ slug: "gmail", classes: ["read", "outbound"] }), installed: true, snapshot: "s", installedAt: null, problem: null, paused: "sandbox" },
        { botId: "broken", allowlist: null, installed: false, snapshot: null, installedAt: null, problem: "bad allowlist", paused: null },
      ],
      policy: { nonReadAllowed: true, sandboxed: true, unsandboxedOptIn: false, warning: "w", confirm: "c" },
    };
    expect(botAccessFromOverview(overview, "chief").line).toBe("Can access: Gmail (reads freely; asks before sending)");
    expect(botAccessFromOverview(overview, "paused").line).toBe("Apps paused: sandbox off");
    expect(botAccessFromOverview(overview, "broken").line).toBe("No apps");
    expect(botAccessFromOverview(overview, "other").line).toBe("No apps");
  });
});
