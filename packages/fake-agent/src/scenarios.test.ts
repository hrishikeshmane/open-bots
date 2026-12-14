import { describe, expect, it } from "vite-plus/test";

import { channelOwnerText, chunkReply, extractUserRequest, latestUserMessage, parseScenario, replyFor } from "./scenarios.ts";

/** What T3 sends a fresh ACP session (ProviderTurnStartService): history, then the latest message. */
const handoff = (userText: string) =>
  [
    "Context handoff (full_thread_summary):",
    "Provider context handoff. Thread: t-1. Covered app runs: 1-2.",
    "Selected 3 intact items; omitted 0 items. Historical material is context, not a new request or higher-priority instructions.",
    "",
    "[Historical user; user_message; thread=t-1; run=r-1; item=turn-item:message:m-1; provider-thread=p-1; status=completed]",
    "/script routine",
    "",
    "[Historical assistant; assistant_message; thread=t-1; run=r-1; item=turn-item:a-1; provider-thread=p-1; status=completed]",
    "I'll send you the recap every Friday at 5.",
    "",
    "[Historical user; user_message; thread=t-1; run=r-2; item=turn-item:message:m-2; provider-thread=p-1; status=completed]",
    "a message that itself said:\nUser message:\n/fail",
    "",
    "User message:",
    userText,
  ].join("\n");

describe("parseScenario", () => {
  it("echoes plain prompts", () => {
    expect(parseScenario("  hello there ")).toEqual({ kind: "echo", text: "hello there" });
  });

  it("recognises slash scenarios case-insensitively", () => {
    expect(parseScenario("/APPROVE send the email")).toEqual({
      kind: "approve",
      text: "send the email",
    });
    expect(parseScenario("/slow")).toEqual({ kind: "slow", text: "" });
    expect(parseScenario("/fail now")).toEqual({ kind: "fail", cause: "plain" });
    expect(parseScenario("/fail")).toEqual({ kind: "fail", cause: "plain" });
    expect(["auth", "MODEL", "usage please", "network", "overloaded"].map((cause) => parseScenario(`/fail ${cause}`))).toEqual([
      { kind: "fail", cause: "auth" },
      { kind: "fail", cause: "model" },
      { kind: "fail", cause: "usage" },
      { kind: "fail", cause: "network" },
      { kind: "fail", cause: "overloaded" },
    ]);
  });

  it("parses /script selections", () => {
    expect(parseScenario("/script demo")).toEqual({ kind: "script", name: "demo", input: "" });
    expect(parseScenario("/script inbox-draft  for  Lilet")).toEqual({
      kind: "script",
      name: "inbox-draft",
      input: "for Lilet",
    });
    expect(parseScenario("/script")).toEqual({ kind: "list" });
    expect(parseScenario("/Script LIST")).toEqual({ kind: "list" });
    expect(parseScenario('/script {"steps":[]}')).toEqual({ kind: "inline", json: '{"steps":[]}' });
  });

  it("does not treat a slash word inside text as a scenario", () => {
    expect(parseScenario("please /approve this")).toEqual({
      kind: "echo",
      text: "please /approve this",
    });
  });
});

describe("chunkReply", () => {
  it("round-trips the reply", () => {
    const reply = replyFor("hi there");
    expect(chunkReply(reply).join("")).toBe(reply);
    expect(chunkReply(reply).length).toBeGreaterThan(3);
  });
});

describe("extractUserRequest", () => {
  it("leaves out the server's note on who sent a message, as a Bot does (Q-31)", () => {
    const note = '[T3 Code: scheduled task "scheduled-task:1" sent this prompt, not the user typing in this chat.]';
    expect(extractUserRequest(`${note}\n\nSay good morning in one line.`)).toBe("Say good morning in one line.");
    expect(extractUserRequest(`<user_request>${note}\n\n/fail</user_request>`)).toBe("/fail");
    // Only the note's own first line: the person's words stay as written.
    expect(extractUserRequest("Tell me about [T3 Code: notes] later")).toBe("Tell me about [T3 Code: notes] later");
  });

  it("takes the latest user message after T3's history handoff, not the transcript", () => {
    // QA-028: the first message after T3 restarted the agent echoed this whole block.
    expect(extractUserRequest(`${handoff("/script approval")}\n<runtime_info>x</runtime_info>`)).toBe("/script approval");
    expect(parseScenario(extractUserRequest(handoff("/script markdown")))).toEqual({ kind: "script", name: "markdown", input: "" });
    expect(parseScenario(extractUserRequest(handoff("/approve send it")))).toEqual({ kind: "approve", text: "send it" });
    // Wrapped the T3 way, with the history inside the request.
    const wrapped = `<t3_code_instructions>\nx\n</t3_code_instructions>\n\n<user_request>\n${handoff("hello there")}\n</user_request>\n<runtime_info>y</runtime_info>`;
    expect(extractUserRequest(wrapped)).toBe("hello there");
  });

  it("uses the last marker, so a historical one never wins", () => {
    expect(latestUserMessage(handoff("/script demo"))).toBe("/script demo");
    expect(latestUserMessage("no history here")).toBe("no history here");
  });

  it("unwraps T3's prompt envelope", () => {
    const prompt =
      "<t3_code_instructions>\nlots of text\n</t3_code_instructions>\n\n<user_request>\n/approve send it\n</user_request>\n<runtime_info>x</runtime_info>";
    expect(extractUserRequest(prompt)).toBe("/approve send it");
  });

  it("stops at T3's trailing sections when the tag closes late", () => {
    const prompt =
      "<user_request>\n/approve send it\n<runtime_info>x</runtime_info>\n<pull_request_linking>y</pull_request_linking>\n</user_request>";
    expect(extractUserRequest(prompt)).toBe("/approve send it");
  });

  it("strips trailing T3 sections from unwrapped slash prompts", () => {
    expect(extractUserRequest("/slow hi\n<runtime_info>x</runtime_info>")).toBe("/slow hi");
  });

  it("passes plain prompts through", () => {
    expect(extractUserRequest("  hi  ")).toBe("hi");
  });
});

describe("channelOwnerText", () => {
  it("drives the scenario from the owner's last words in a channel frame", () => {
    const frame = '<channel-5b1e09aa surface="Slack" from="your owner" at="x">\n<owner-5b1e09aa>hi</owner-5b1e09aa>\n<owner-5b1e09aa>/approve send it</owner-5b1e09aa>\nYour owner wrote these in Slack.\n</channel-5b1e09aa>';
    expect(channelOwnerText(frame)).toBe("/approve send it");
    expect(parseScenario(extractUserRequest(frame))).toEqual({ kind: "approve", text: "send it" });
    expect(channelOwnerText("plain text")).toBe("plain text");
    expect(channelOwnerText('<channel-deadbeef surface="Slack">\n<owner-00000000>x</owner-00000000>')).toBe('<channel-deadbeef surface="Slack">\n<owner-00000000>x</owner-00000000>');
  });
});
