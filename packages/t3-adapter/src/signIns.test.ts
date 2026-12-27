import * as fs from "node:fs";
import * as path from "node:path";

import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { toSignInEvent } from "./signIns.ts";

const at = DateTime.makeUnsafe(1_000);
const session = { sessionId: "s1", subject: "mcp-client", scopes: ["orchestration:read"], permissions: ["orchestration:read", "settings:write"], client: { label: "T3 Code · mini", deviceType: "bot" }, issuedAt: at };
const code = { id: "c1", subject: "one-time-token", scopes: ["access:write"], label: "phone · via mini", createdAt: at };
const event = (type: string, payload: unknown) => toSignInEvent({ version: 1, revision: 1, type, payload } as never);

describe("the server's live sign-in list (signIns.ts)", () => {
  it("gives sessions and open codes as plain records, with every scope they hold", () => {
    const s = { kind: "session", id: "s1", subject: "mcp-client", label: "T3 Code · mini", scopes: ["orchestration:read", "settings:write"], at: 1_000 };
    const c = { kind: "code", id: "c1", subject: "one-time-token", label: "phone · via mini", scopes: ["access:write"], at: 1_000 };
    expect(event("snapshot", { pairingLinks: [code], clientSessions: [session] })).toEqual({ type: "seen", records: [c, s] });
    expect(event("clientUpserted", session)).toEqual({ type: "seen", records: [s] });
    expect(event("pairingLinkUpserted", { ...code, label: undefined })).toEqual({ type: "seen", records: [{ ...c, label: null }] });
    expect(event("clientRemoved", { sessionId: "s1" })).toEqual({ type: "gone", id: "s1" });
    expect(event("pairingLinkRemoved", { id: "c1" })).toEqual({ type: "gone", id: "c1" });
    expect(event("something new", {})).toBeNull();
  });

  it("the launcher's browser codes hold the server's standard scopes, all but source-control:write", () => {
    const launcher = fs.readFileSync(path.join(import.meta.dirname, "../../../apps/openbots/src/remote/deviceSessions.mjs"), "utf8");
    const scopes = /export const BROWSER_SERVER_SCOPES = Object\.freeze\((\[[^\]]*\])\);/.exec(launcher)?.[1]?.replace(/,\s*\]$/, "]");
    expect(JSON.parse(String(scopes)).toSorted()).toEqual(AuthStandardClientScopes.filter((scope) => scope !== "source-control:write").toSorted());
  });
});
