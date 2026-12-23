// @vitest-environment jsdom
/** An upload's bytes go only where the gate says (askFirst.ts). T3's cycle around them is stubbed to its transfer. */
import * as Effect from "effect/Effect";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@t3tools/client-runtime/state/attachments", async (original) => ({
  ...(await original<object>()),
  createAttachmentEnvironmentAtoms: () => ({ createUploadUrl: { label: "upload" }, remove: { label: "remove" } }),
  runAttachmentUploadCycle: (options: { transport: (url: string) => Effect.Effect<void, Error> }) =>
    options.transport("http://localhost:4773/api/uploads/signed").pipe(
      Effect.match({ onSuccess: () => ({ status: "uploaded", attachmentId: "a1" }), onFailure: (error) => ({ status: "failed", attachmentId: null, error }) }),
    ),
}));

const { makeAttachments } = await import("./attachments.ts");
const opened: Array<string> = [];
class FakeRequest extends EventTarget {
  readonly upload = new EventTarget();
  readonly status = 200;
  timeout = 0;
  open(_method: string, url: string) {
    opened.push(url);
  }
  setRequestHeader() {}
  send() {
    queueMicrotask(() => this.dispatchEvent(new Event("load")));
  }
  abort() {
    this.dispatchEvent(new Event("abort"));
  }
}
const upload = (before: (url: string) => Promise<string>) => {
  const { upload } = makeAttachments({ core: { atomRuntime: null, catalog: { catalogValueAtom: null }, gate: { before } } } as never);
  return upload.run({ get: () => ({ entries: new Map() }) } as never, { environmentId: "env" as never, file: new File(["x"], "note.txt", { type: "text/plain" }) });
};

describe("an upload", () => {
  beforeEach(() => {
    opened.length = 0;
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
  });

  it("sends its bytes to the address the gate gives", async () => {
    expect((await upload(async (url) => url.replace("localhost", "127.0.0.1"))).ok).toBe(true);
    expect(opened).toEqual(["http://127.0.0.1:4773/api/uploads/signed"]);
  });

  it("sends nothing when the gate refuses, and says why", async () => {
    const result = await upload(async () => Promise.reject(new Error("another program has its port")));
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("another program has its port") });
    expect(opened).toEqual([]);
  });
});
