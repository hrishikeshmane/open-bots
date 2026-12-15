/**
 * `readBotChatArchive` (QA Q-11): it reads the archived list again and says so once THAT read has
 * answered, never on the value from before the refresh nor on the refresh's own "waiting", and
 * nothing after its cancel. A side chat's page calls a chat missing on it.
 */
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

/** Each read of the fake archive query waits for the test to answer it. */
const answers: Array<(value: { readonly threads: ReadonlyArray<unknown> }) => void> = [];
const query = Atom.make(Effect.promise(() => new Promise<{ readonly threads: ReadonlyArray<unknown> }>((resolve) => answers.push(resolve))));

vi.mock("../../connection/client", () => ({ t3: { shell: { archivedQuery: () => query } } }));

const { appAtomRegistry } = await import("../atomRegistry");
const { readBotChatArchive } = await import("./chats");

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("readBotChatArchive", () => {
  it("answers once the read it asked for has come back, not on the list it had", async () => {
    // The page's list is mounted and already read once.
    const unmount = appAtomRegistry.mount(query);
    answers.shift()!({ threads: [] });
    await flush();
    expect(appAtomRegistry.get(query).waiting).toBe(false);

    const onRead = vi.fn();
    const stop = readBotChatArchive("env" as never, onRead);
    await flush();
    // A fresh read went out; until it answers, nothing is known.
    expect(answers).toHaveLength(1);
    expect(onRead).not.toHaveBeenCalled();
    answers.shift()!({ threads: [] });
    await flush();
    expect(onRead).toHaveBeenCalledTimes(1);
    // Later reads (the page's retries) don't call it again.
    appAtomRegistry.refresh(query);
    answers.shift()!({ threads: [] });
    await flush();
    expect(onRead).toHaveBeenCalledTimes(1);
    stop();
    unmount();
  });

  it("says nothing once cancelled", async () => {
    const unmount = appAtomRegistry.mount(query);
    await flush();
    while (answers.length > 0) answers.shift()!({ threads: [] });
    await flush();
    const onRead = vi.fn();
    const stop = readBotChatArchive("env" as never, onRead);
    await flush();
    stop();
    while (answers.length > 0) answers.shift()!({ threads: [] });
    await flush();
    expect(onRead).not.toHaveBeenCalled();
    unmount();
  });
});
