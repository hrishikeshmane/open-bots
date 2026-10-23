/** The roster's surface marks (QA M2 P2-1): every surface bound to the Bot, never only Slack. */
import type { ChannelView } from "@open-bots/bot-kit/control";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../connection/control", () => ({ launcherControlClient: () => null, useLauncherControl: () => null }));

const { boundSurfacesOf } = await import("./store");

const view = (surface: "slack" | "telegram", over: Partial<ChannelView> = {}) => ({ surface, connected: true, enabled: true, bot: { botId: "ana", name: "Ana", gone: false }, ...over }) as unknown as ChannelView;
const ready = (...surfaces: ReadonlyArray<ChannelView>) => ({ status: "ready" as const, error: null, list: { surfaces, whatsapp: { available: false as const, reason: "" } } });

describe("boundSurfacesOf", () => {
  it("lists Telegram as well as Slack, in surface order", () => {
    expect(boundSurfacesOf(ready(view("slack"), view("telegram")), "ana")).toEqual(["slack", "telegram"]);
    expect(boundSurfacesOf(ready(view("telegram")), "ana")).toEqual(["telegram"]);
  });

  it("leaves out a surface that is off, not connected, gone or another Bot's", () => {
    const list = ready(view("slack", { enabled: false }), view("telegram", { bot: { botId: "ana", name: "Ana", gone: true } }));
    expect(boundSurfacesOf(list, "ana")).toEqual([]);
    expect(boundSurfacesOf(ready(view("telegram", { connected: false })), "ana")).toEqual([]);
    expect(boundSurfacesOf(ready(view("telegram")), "ben")).toEqual([]);
    expect(boundSurfacesOf({ status: "loading", list: null, error: null }, "ana")).toEqual([]);
  });
});
