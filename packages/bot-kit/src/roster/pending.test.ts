// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { replayThreadChatSteps } from "@open-bots/t3-adapter/fixtures";
import { pendingApprovalTarget } from "@open-bots/t3-adapter/policy";
import { describe, expect, it } from "vite-plus/test";

import { statusLine, type RosterThread } from "./status.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeDir = process.env.OPEN_BOTS_FAKE_FIXTURES ?? path.resolve(here, "../../../fake-agent/fixtures");
const fake = (name: string) => (JSON.parse(fs.readFileSync(path.join(fakeDir, `${name}.json`), "utf8")) as { stream: unknown[] }).stream;

/** The roster line of every distinct pending request in a recorded run, as the shell + fetchPreview give it. */
function linesWhilePending(name: string): ReadonlyArray<string> {
  const lines = new Map<string, string>();
  for (const chat of replayThreadChatSteps(fake(name))) {
    const target = pendingApprovalTarget(chat);
    if (target === null || lines.has(target.requestId)) continue;
    // T3's shell names the request by id and kind only ("command" for these tool calls).
    const thread: RosterThread = {
      id: "t",
      updatedAt: "",
      status: "running",
      pendingRuntimeRequest: { id: target.requestId, kind: "command" },
      lastError: null,
      latestRunCompletedAt: null,
      lastVisitedAt: null,
      activityRunStatus: "running",
      pendingDetail: target,
    };
    lines.set(target.requestId, statusLine(thread));
  }
  return [...lines.values()];
}

describe("roster lines for recorded fake-agent approvals (QA-005)", () => {
  it("names the draft of /script inbox-draft as an email to its recipient", () => {
    expect(linesWhilePending("inbox-draft.send")).toEqual(["Wants to send an email to Lilet Park"]);
  });

  it("names the app of a connector write and the command of /script approval", () => {
    expect(linesWhilePending("approval.allow")).toEqual(["Wants to use Notes", "Wants to run a command"]);
  });
});
