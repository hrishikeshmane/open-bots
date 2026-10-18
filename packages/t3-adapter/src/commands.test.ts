import { OrchestrationV2DispatchCommandError, PersistChatAttachmentsError } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { failure, notSentFailure, sendFailure } from "./commands.ts";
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
