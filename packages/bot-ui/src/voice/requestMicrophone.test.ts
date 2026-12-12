/**
 * Opening the microphone: the chosen one, or the default when it isn't plugged in (never an
 * error for that); any other refusal is passed on. The devices are this test's own.
 */
import { describe, expect, it } from "vite-plus/test";

import { requestMicrophone } from "./requestMicrophone";

const stream = (id: string) => ({ id, getTracks: () => [] }) as unknown as MediaStream;
const fail = (name: string) => Object.assign(new Error(name), { name });

function devices(plugged: ReadonlyArray<string>, refuse?: string) {
  const asked: Array<unknown> = [];
  return {
    asked,
    getUserMedia: async (constraints: MediaStreamConstraints) => {
      asked.push(constraints.audio);
      if (refuse) throw fail(refuse);
      const audio = constraints.audio;
      if (typeof audio === "object" && audio !== null && "deviceId" in audio) {
        const id = (audio.deviceId as { exact: string }).exact;
        if (!plugged.includes(id)) throw fail("OverconstrainedError");
        return stream(id);
      }
      return stream("default");
    },
  };
}

describe("requestMicrophone", () => {
  it("opens the chosen microphone", async () => {
    expect((await requestMicrophone("usb", undefined, devices(["usb"]))).id).toBe("usb");
  });

  it("falls back to the default when the chosen one isn't plugged in", async () => {
    const media = devices([]);
    expect((await requestMicrophone("usb", undefined, media)).id).toBe("default");
    expect(media.asked).toEqual([{ deviceId: { exact: "usb" } }, true]);
  });

  it("asks for the default directly when none is chosen", async () => {
    const media = devices([]);
    expect((await requestMicrophone("", undefined, media)).id).toBe("default");
    expect(media.asked).toEqual([true]);
  });

  it("passes a refusal on (the caller says how to allow it)", async () => {
    await expect(requestMicrophone("usb", undefined, devices(["usb"], "NotAllowedError"))).rejects.toMatchObject({ name: "NotAllowedError" });
  });
});
