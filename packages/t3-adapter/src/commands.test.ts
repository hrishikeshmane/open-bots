import { OrchestrationV2DispatchCommandError } from "@t3tools/contracts/orchestrationV2";
import { PersistChatAttachmentsError } from "@t3tools/contracts/chatAttachment";
import { describe, expect, it } from "vite-plus/test";

import { answeredAlready, describeError, failure, failureCodes, NOT_CONNECTED_ERROR, notSentFailure, PROVIDER_OFF_WORDS, sendFailure } from "./commands.ts";
import { imagesRefusal } from "./thread.ts";

describe("sendFailure (a message send only)", () => {
  it("tells a refusal, a failure before sending and a lost answer apart", () => {
    // T3 answered and refused it.
    const refused = new OrchestrationV2DispatchCommandError({ commandId: "c1" as never, commandType: "message.dispatch", message: "The run can't be steered yet" });
    expect(sendFailure(failure(refused))).toBe("refused");
    // It was never dispatched: storing its images failed (only that upload raises this), the
    // adapter's own check refused it, not connected, an unknown environment, a connection that
    // failed to set up, no permission, reading the thread.
    expect(sendFailure(failure(new PersistChatAttachmentsError({ message: "Could not store the image" })))).toBe("not-sent");
    const checked = notSentFailure(new Error("dot.png is too large to send"));
    expect(sendFailure(checked)).toBe("not-sent");
    expect(checked).toMatchObject({ ok: false, error: "dot.png is too large to send" });
    for (const _tag of ["EnvironmentRpcUnavailableError", "EnvironmentNotRegisteredError", "ConnectionTransientError", "ConnectionBlockedError", "EnvironmentAuthorizationError", "OrchestrationV2GetThreadProjectionError"]) {
      expect(sendFailure(failure({ _tag, message: "x" })), _tag).toBe("not-sent");
    }
    // The answer was lost (a timeout, a socket that dropped): T3 may have taken it.
    expect(sendFailure(failure({ _tag: "RpcClientError", message: "socket closed" }))).toBe("unknown");
    expect(sendFailure(failure({ _tag: "TimeoutError" }))).toBe("unknown");
    expect(sendFailure(failure(new Error("anything else")))).toBe("unknown");
    expect(sendFailure({ ok: true, value: undefined })).toBeNull();
  });
});

describe("answeredAlready (two tabs answered one card at once)", () => {
  const refusal = (message: string) => failure(new OrchestrationV2DispatchCommandError({ commandId: "c1" as never, commandType: "thread.user-input.respond", message }));
  const closed = refusal("Runtime request runtime-request:provider:acpRegistry:provider-turn:x:native-request:y%3Aelicitation%3A1:89cf1116 is resolved.");
  it("knows the server's refusal of an answer to a card it closed already, and says it plainly (never its internal id)", () => {
    expect(answeredAlready(closed)).toBe(true);
    expect(closed).toMatchObject({ ok: false, error: "This was answered already." });
  });
  it("is no other failure: another refusal, a lost answer, a success", () => {
    expect(answeredAlready(refusal("Runtime request q1 was not found."))).toBe(false);
    expect(answeredAlready(refusal("This question needs an answer. Answer it or stop the turn."))).toBe(false);
    expect(answeredAlready(failure({ _tag: "RpcClientError", message: "socket closed" }))).toBe(false);
    expect(answeredAlready({ ok: true, value: undefined })).toBe(false);
    // Only T3's whole sentence: the words inside a longer one (the Bot's own) are not it.
    expect(answeredAlready(refusal("I read: Runtime request q1 is resolved. Then I stopped."))).toBe(false);
  });
});

describe("imagesRefusal (checked before a send, so nothing is uploaded only to be refused)", () => {
  const MiB = 1024 * 1024;
  const image = (overrides: Partial<{ name: string; mimeType: string; sizeBytes: number; dataUrl: string }> = {}) => ({
    name: "dot.png",
    mimeType: "image/png",
    sizeBytes: 68,
    dataUrl: "data:image/png;base64,iVBORw0KGgo=",
    ...overrides,
  });
  it("passes what T3 takes, and says why it wouldn't take the rest", () => {
    expect(imagesRefusal(undefined)).toBeNull();
    expect(imagesRefusal([])).toBeNull();
    expect(imagesRefusal([image(), image({ name: "b.jpg", mimeType: "image/jpeg" })])).toBeNull();
    expect(imagesRefusal([image({ sizeBytes: 11 * MiB })])).toBe("dot.png is too large to send: images can be up to 10 MiB each.");
    expect(imagesRefusal(Array.from({ length: 9 }, () => image({ sizeBytes: 9.5 * MiB })))).toMatch(/80 MiB/);
    expect(imagesRefusal(Array.from({ length: 101 }, () => image()))).toMatch(/up to 100 files/);
    expect(imagesRefusal([image({ mimeType: "application/pdf" })])).toBe("dot.png can't be sent: only images can be attached.");
    expect(imagesRefusal([image({ name: "x".repeat(300) })])).toMatch(/can't be sent as an image attachment/);
  });
});

describe("sendFailure for a command id T3 refused before", () => {
  it("reads refused (the intro's attempts rely on it)", () => {
    // T3 keeps a rejected receipt and answers the same id this way for good (Orchestrator
    // OrchestratorCommandPreviouslyRejectedError, sent as its dispatch error): the bot-web intro
    // records the attempt and takes the next one instead of retrying the refused id.
    const again = new OrchestrationV2DispatchCommandError({
      commandId: "openbots-intro:t1:2" as never,
      commandType: "thread.turn.start",
      message: "Command openbots-intro:t1:2 was previously rejected: Thread t1 already has an active run",
    });
    expect(sendFailure(failure(again))).toBe("refused");
  });
});

describe("describeError never names the machine T3 connects to", () => {
  // What T3's `msg\`${{ host: label }} is not connected.\`` makes (gt-i18n's message shape), as
  // rpc/client.ts puts it on an EnvironmentRpcUnavailableError when the server has stopped. The
  // label is the computer's own name.
  const host = "build-box-17.lan.example.net";
  const named = (tree: ReadonlyArray<unknown>, english: string) => ({
    _tag: "EnvironmentRpcUnavailableError",
    environmentId: "env-1",
    message: english,
    i18nMessage: [{ tree, values: { host }, formats: {}, $_hash: "849d98121b8e81c5" }],
  });

  it("says OpenBots' server where T3 names the host, in every sentence that does", () => {
    const stopped = named([["host"], " is not connected."], `${host} is not connected.`);
    expect(describeError(stopped)).toBe("OpenBots' server is not connected.");
    expect(describeError(stopped)).toBe(NOT_CONNECTED_ERROR);
    // The same words reach the send toast ("Couldn't send it: …") and a failed bubble.
    expect(failure(stopped)).toMatchObject({ ok: false, error: "OpenBots' server is not connected." });
    expect(notSentFailure(stopped)).toMatchObject({ ok: false, error: "OpenBots' server is not connected." });
    const quiet = named([["host"], " did not confirm the message within 60 seconds."], `${host} did not confirm the message within 60 seconds.`);
    expect(describeError(quiet)).toBe("OpenBots' server did not confirm the message within 60 seconds.");
    const dropped = { _tag: "ConnectionTransientError", reason: "transport", detail: `${host} disconnected.`, i18nMessage: [{ tree: [["host"], " disconnected."], values: { host }, formats: {}, $_hash: "0" }] };
    expect(describeError(dropped)).toBe("OpenBots' server disconnected.");
  });

  it("leaves every other error's words as they were", () => {
    expect(describeError({ _tag: "EnvironmentRpcUnavailableError", message: "Environment env-1 is offline.", i18nMessage: ["Environment env-1 is offline."] })).toBe("Environment env-1 is offline.");
    expect(describeError(new Error("dot.png is too large to send"))).toBe("dot.png is too large to send");
    expect(describeError({ _tag: "ConnectionBlockedError", detail: "The environment credential is invalid." })).toBe("The environment credential is invalid.");
  });
});

describe("a message refused because the Bots are turned off on the server", () => {
  // As the send's refusal arrives (measured with the pinned effect's Schema.Defect round trip): T3's
  // dispatch error, its sentence as the message and detail, the cause a plain Error named by its tag.
  const sentence = 'Provider instance "claude-bots" is disabled for project 7f3c2a10-0000-4000-8000-000000000000.';
  const refused = () => {
    const cause = new Error(sentence);
    cause.name = "ThreadManagementProviderInstanceDisabledError";
    return { _tag: "OrchestrationV2DispatchCommandError", commandId: "c1", commandType: "thread.turn.start", message: sentence, detail: sentence, cause };
  };

  it("says it in the app's words, with the one thing that turns them on, never the server's sentence", () => {
    expect(describeError(refused())).toBe(PROVIDER_OFF_WORDS);
    const result = failure(refused());
    expect(result.ok ? null : result.error).toBe(PROVIDER_OFF_WORDS);
    expect(PROVIDER_OFF_WORDS).toContain("Run openbots setup there");
    expect(PROVIDER_OFF_WORDS).not.toMatch(/instance|project|claude-bots/i);
    // A cause that is the tagged error itself (not over the wire) is the same.
    expect(describeError({ _tag: "ThreadManagementProviderInstanceDisabledError", message: sentence })).toBe(PROVIDER_OFF_WORDS);
    // It is still a refusal (nothing was sent), as before.
    expect(sendFailure(failure(refused()))).toBe("refused");
  });

  it("goes by the code alone: the same sentence under another code is left as it is", () => {
    expect(describeError({ _tag: "OrchestrationV2DispatchCommandError", message: sentence, detail: sentence })).toBe(sentence);
    expect(failureCodes(refused())).toEqual(["OrchestrationV2DispatchCommandError", "ThreadManagementProviderInstanceDisabledError"]);
  });
});
