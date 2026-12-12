/**
 * Microphones: the list from the browser's devices (named even before access), the chosen one
 * opened only when it is plugged in (else the default, never an error), and failures in words
 * that say what to do. The devices are this test's own: nothing reads the host's.
 */
import { describe, expect, it } from "vite-plus/test";

import { audioInputs, microphoneProblem, microphoneToOpen, resolveMicrophone, type MediaDeviceInfoLike, type MediaDevicesLike } from "./microphones";

const input = (deviceId: string, label = ""): MediaDeviceInfoLike => ({ deviceId, kind: "audioinput", label });
const devices = (list: ReadonlyArray<MediaDeviceInfoLike>): MediaDevicesLike => ({ enumerateDevices: async () => list });

describe("microphones", () => {
  it("lists audio inputs without the default's aliases, named when the browser hides names", () => {
    expect(audioInputs([input("default", "Default - Built-in"), input("communications"), input("a1"), input("b2", "USB mic"), { deviceId: "cam", kind: "videoinput", label: "Camera" }])).toEqual([
      { id: "a1", label: "Microphone 1" },
      { id: "b2", label: "USB mic" },
    ]);
  });

  it("opens the chosen one when it is plugged in, else the default", async () => {
    expect(resolveMicrophone("b2", [{ id: "b2", label: "USB mic" }])).toBe("b2");
    expect(resolveMicrophone("gone", [{ id: "b2", label: "USB mic" }])).toBe("");
    expect(resolveMicrophone("", [{ id: "b2", label: "USB mic" }])).toBe("");
    expect(await microphoneToOpen("b2", devices([input("b2", "USB mic")]))).toBe("b2");
    expect(await microphoneToOpen("b2", devices([]))).toBe("");
  });

  it("never throws: no device API, or one that fails, means the default", async () => {
    expect(await microphoneToOpen("b2", null)).toBe("");
    expect(await microphoneToOpen("b2", {})).toBe("");
    expect(await microphoneToOpen("b2", { enumerateDevices: () => Promise.reject(new Error("no")) })).toBe("");
  });

  it("a blocked microphone says how to allow it", () => {
    expect(microphoneProblem({ name: "NotAllowedError" })).toMatch(/blocked for this site\. Allow it in the browser's site settings/);
    expect(microphoneProblem({ name: "NotFoundError" })).toMatch(/No microphone was found/);
    expect(microphoneProblem({ name: "NotReadableError" })).toMatch(/Another app/);
    expect(microphoneProblem(new Error("x"))).toBe("Couldn't open the microphone. Try again.");
  });
});
