/**
 * This browser's microphones (Settings › Voice › Microphone) and which one dictation opens.
 *
 * The list is `enumerateDevices()`'s audio inputs; their names are empty until the site may use the
 * microphone (then "Microphone 1"…). The chosen one is kept by deviceId (voicePrefs). One that isn't
 * plugged in now is never an error: dictation opens the default, and the row says so quietly.
 * T3's requestMicrophone (bot-ui voice/requestMicrophone) covers the moment it is unplugged between
 * the check and the open.
 *
 * Tests pass their own `MediaDevicesLike`; nothing here reads what the host has.
 */
import { useEffect, useState } from "react";

export interface MediaDeviceInfoLike {
  readonly deviceId: string;
  readonly kind: string;
  readonly label: string;
  readonly groupId?: string;
}

export interface MediaDevicesLike {
  enumerateDevices?(): Promise<ReadonlyArray<MediaDeviceInfoLike>>;
  getUserMedia?(constraints: MediaStreamConstraints): Promise<MediaStream>;
  addEventListener?(type: "devicechange", listener: () => void): void;
  removeEventListener?(type: "devicechange", listener: () => void): void;
}

export interface Microphone {
  readonly id: string;
  readonly label: string;
}

const scopeDevices = (): MediaDevicesLike | null => (typeof navigator === "undefined" ? null : ((navigator.mediaDevices as MediaDevicesLike | undefined) ?? null));

/** The ids a browser gives its "follow the system" entries: the plain default covers them. */
const VIRTUAL = new Set(["", "default", "communications"]);

/** Audio inputs, named ("Microphone 2" when the browser hides names), without the default's aliases. */
export function audioInputs(devices: ReadonlyArray<MediaDeviceInfoLike>): ReadonlyArray<Microphone> {
  const inputs = devices.filter((device) => device.kind === "audioinput" && !VIRTUAL.has(device.deviceId));
  return inputs.map((device, index) => ({ id: device.deviceId, label: device.label.trim() || `Microphone ${index + 1}` }));
}

export async function listMicrophones(devices: MediaDevicesLike | null = scopeDevices()): Promise<ReadonlyArray<Microphone> | null> {
  if (devices?.enumerateDevices === undefined) return null;
  try {
    return audioInputs(await devices.enumerateDevices());
  } catch {
    return null;
  }
}

/** The deviceId to open: the chosen one when it is plugged in now, else "" (the default). */
export function resolveMicrophone(chosenId: string, present: ReadonlyArray<Microphone> | null): string {
  if (chosenId === "" || present === null) return "";
  return present.some((microphone) => microphone.id === chosenId) ? chosenId : "";
}

/** Before a dictation opens the microphone: the chosen one if it is here. Never throws. */
export async function microphoneToOpen(chosenId: string, devices: MediaDevicesLike | null = scopeDevices()): Promise<string> {
  if (chosenId === "") return "";
  return resolveMicrophone(chosenId, await listMicrophones(devices));
}

/** This browser's microphones, kept current as they are plugged in and out (`devicechange`). */
export function useMicrophones(devices: MediaDevicesLike | null = scopeDevices()): { readonly microphones: ReadonlyArray<Microphone> | null; readonly refresh: () => void } {
  const [microphones, setMicrophones] = useState<ReadonlyArray<Microphone> | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let live = true;
    const read = () =>
      void listMicrophones(devices).then((next) => {
        if (live) setMicrophones(next);
      });
    read();
    devices?.addEventListener?.("devicechange", read);
    return () => {
      live = false;
      devices?.removeEventListener?.("devicechange", read);
    };
  }, [devices, asked]);
  return { microphones, refresh: () => setAsked((count) => count + 1) };
}

/** What a microphone failure means, in words that say what to do. */
export function microphoneProblem(cause: unknown): string {
  const name = typeof cause === "object" && cause !== null && "name" in cause ? String((cause as { name: unknown }).name) : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Microphone access is blocked for this site. Allow it in the browser's site settings (the icon at the start of the address bar), then try again.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No microphone was found. Plug one in, then try again.";
    case "NotReadableError":
    case "AbortError":
      return "Another app is using the microphone. Close it, then try again.";
    default:
      return "Couldn't open the microphone. Try again.";
  }
}
