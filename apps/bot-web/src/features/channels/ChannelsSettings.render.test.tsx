// @vitest-environment jsdom
/**
 * Settings › Channels with Telegram (Channels M2): the real Telegram row (its status line, Connect),
 * the connect sheet's BotFather step and its pairing step ("Open in Telegram", the /start
 * fallback, the confirm card), and the detail's router list and files switch writing `reachable`
 * and `files`.
 */
import { normalizeSlackView, normalizeTelegramView, type ChannelsList, type TelegramView } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const TELEGRAM = {
  surface: "telegram",
  connected: true,
  enabled: true,
  profile: "full",
  tokens: { bot: "7000000001:…abcd", botId: "7000000001", username: "@ana_helper_bot", botName: "Ana" },
  bot: { botId: "ana", name: "Ana" },
  reachable: [{ botId: "scout", name: "Scout" }],
  principal: { userId: "424242", teamId: "7000000001", convId: "424242", pairedAt: "2026-10-22T09:00:00.000Z", userName: "@the_owner" },
  pairing: { state: "none" },
  session: { armed: true, reason: null, held: 0, limits: { idleMs: 900_000, maxMs: 7_200_000, never: false } },
  gateway: { state: "running" },
  transitAccepted: true,
  files: false,
  startLink: "https://t.me/ana_helper_bot",
};

const world = {
  hash: "",
  telegram: normalizeTelegramView(TELEGRAM) as TelegramView,
  updates: [] as Array<{ surface: string; patch: unknown }>,
  mode: "desktop" as "desktop" | "phone",
  /** A launcher before Telegram lists Slack alone. */
  slackOnly: false,
  held: [] as Array<{ key: string; text: string; at: string; waitingFor: "session" | "bot"; files: [] }>,
  pairings: 0,
  /** The primary Bot's slug (the sheet's default pick), or none. */
  primary: null as string | null,
  /** What saving the token turns Telegram's view into (null: it stays as it is). */
  savesTo: null as TelegramView | null,
};
const list = (): ChannelsList => ({ surfaces: world.slackOnly ? [normalizeSlackView({ surface: "slack" })] : [normalizeSlackView({ surface: "slack" }), world.telegram], whatsapp: { available: false, reason: "WhatsApp doesn't allow personal AI assistants." } });

const client = {
  // The launcher stream's topic `/v1/channels`, read with plain GETs (this launcher has no stream).
  read: async () => ({ ok: true, value: list() }),
  stream: async () => ({ ok: false, status: 404, error: "not found" }),
  channels: {
    list: async () => ({ ok: true, value: list() }),
    update: async (surface: string, patch: unknown) => {
      world.updates.push({ surface, patch });
      return { ok: true, value: world.telegram };
    },
    held: async () => ({ ok: true, value: { messages: world.held, defaultChoice: "ask" } }),
    arm: async () => ({ ok: true, value: { armed: true, released: world.held.length, discarded: 0, remaining: 0 } }),
    startPairing: async () => (world.pairings++, { ok: true, value: { code: "482913", expiresAt: new Date(Date.now() + 600_000).toISOString(), startLink: "https://t.me/ana_helper_bot?start=482913" } }),
    pairing: async () => ({ ok: true, value: { ...world.telegram.pairing, code: null } }),
    saveTokens: async () => ({ ok: true, value: (world.telegram = world.savesTo ?? world.telegram) }),
    confirmPairing: async () => ({ ok: true, value: world.telegram }),
    cancelPairing: async () => ({ ok: true, value: world.telegram }),
    takeover: async () => ({ ok: true, value: world.telegram }),
  },
};

const CONTROL = { environmentId: "env", url: "http://127.0.0.1:4779", token: "tok" };
vi.mock("../../connection/control", () => ({
  useLauncherControl: () => CONTROL,
  readLauncherControl: () => CONTROL,
  launcherControlClient: () => client,
  useIsPhoneCredential: () => false,
}));
const RECORDS = [
  { slug: "ana", spec: { name: "Ana" } },
  { slug: "scout", spec: { name: "Scout" } },
  { slug: "chief", spec: { name: "Chief of Staff" } },
];
vi.mock("../../lib/bots", () => ({
  useBotDirectory: () => ({ records: RECORDS }),
  primarySlugOf: () => world.primary,
}));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: world.mode }) }));
vi.mock("../chat/MessageRows", () => ({ copyText: async () => true }));
vi.mock("~/lib/toast", () => ({ toast: () => undefined }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: (props: { readonly children?: unknown; readonly "data-testid"?: string }) => createElement("a", { "data-testid": props["data-testid"] }, props.children as never),
    useNavigate: () => async () => undefined,
    useLocation: (options: { readonly select: (location: { readonly hash: string; readonly search: Record<string, unknown> }) => unknown }) => options.select({ hash: world.hash, search: {} }),
  };
});

const { ChannelsSettings } = await import("./ChannelsSettings");
const { refreshChannels } = await import("./store");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
async function render() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await rerender();
  // The store is the app's one copy: read this test's list now.
  await act(async () => refreshChannels());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}
/** Renders again (after the shell's mode changed: a tablet turning past md). */
async function rerender() {
  await act(async () => root!.render(createElement(ChannelsSettings)));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  world.hash = "";
  world.updates = [];
  world.telegram = normalizeTelegramView(TELEGRAM);
  world.mode = "desktop";
  world.slackOnly = false;
  world.held = [];
  world.pairings = 0;
  world.primary = null;
  world.savesTo = null;
});
const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const $$ = (testId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const click = async (element: HTMLElement | null) => {
  await act(async () => element?.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};

describe("Settings › Channels: Telegram", () => {
  it("is a real row: its line, then its switch once paired", async () => {
    await render();
    expect($("channels-telegram-status")?.textContent).toBe("On · Ana · paired with @the_owner");
    expect($("channels-telegram-switch")).not.toBeNull();
    expect($("channels-row-telegram")?.getAttribute("aria-disabled")).toBeNull();
    expect(document.body.textContent).not.toContain("Coming soon");
  });

  it("Connect opens the BotFather step, then pairing says Open in Telegram and the /start fallback", async () => {
    world.telegram = normalizeTelegramView({ surface: "telegram" });
    await render();
    expect($("channels-telegram-status")?.textContent).toBe("Not connected");
    await click($("channels-telegram-connect"));
    expect($("channels-botfather-steps")?.textContent).toContain("/newbot");
    expect($("channels-open-botfather")?.getAttribute("href")).toBe("https://t.me/BotFather");
    expect(document.body.textContent).toContain("Messages and replies will pass through Telegram's servers. Bots never post anywhere but this chat.");
    expect(($("channels-save-tokens") as HTMLButtonElement | null)?.disabled).toBe(true);
  });

  it("the pairing step: the code, Open in Telegram to the start link, the fallback; then the confirm card", async () => {
    world.telegram = normalizeTelegramView({ ...TELEGRAM, principal: null, enabled: false });
    await render();
    expect($("channels-telegram-status")?.textContent).toBe("Waiting for pairing");
    await click($("channels-telegram-connect"));
    expect($("channels-pair-code")?.textContent).toBe("482913");
    expect($("channels-pair-open-telegram")?.getAttribute("href")).toBe("https://t.me/ana_helper_bot?start=482913");
    expect($("channels-pair-fallback")?.textContent).toBe("or send /start, then the code, to @ana_helper_bot. Waiting for it…");
    // On a computer: the start link as a QR beside the code (Telegram is on the phone); the photos line.
    expect($("channels-pair-qr")?.querySelector("svg")).not.toBeNull();
    expect($("channels-pair-photos")?.textContent).toBe("Photos arrive compressed: send one as a file to keep the original.");
    await act(async () => root?.unmount());
    document.body.innerHTML = "";
    world.telegram = normalizeTelegramView({ ...TELEGRAM, principal: null, enabled: false, pairing: { state: "candidate", candidate: { userId: "424242", teamId: "7000000001", userName: "@the_owner" } } });
    await render();
    await click($("channels-telegram-connect"));
    expect($("channels-pair-candidate")?.textContent).toContain("Pair with @the_owner (Telegram user 424242)?");
    expect($("channels-pair-confirm")).not.toBeNull();
    expect($("channels-pair-not-me")).not.toBeNull();
  });

  it("the detail: Bots you can switch to writes reachable, the files switch writes files", async () => {
    world.hash = "telegram";
    await render();
    expect($("channels-detail")?.getAttribute("data-surface")).toBe("telegram");
    const boxes = $$("channels-reachable-bot");
    expect(boxes.map((box) => box.getAttribute("data-bot"))).toEqual(["scout", "chief"]);
    expect($("channels-reachable")?.textContent).toContain('"switch to <name>"');
    await click(boxes[1] ?? null);
    expect(world.updates).toContainEqual({ surface: "telegram", patch: { reachable: ["scout", "chief"] } });
    // One switch for the chat: with another Bot reachable it names them all.
    expect(document.body.textContent).toContain("Send files your Bots make");
    expect(document.body.textContent).toContain("Files they save for that reply and links to, up to 25 MB each. They're sent as they are: nothing in them is hidden.");
    await click($("channels-files"));
    expect(world.updates).toContainEqual({ surface: "telegram", patch: { files: true } });
    // The pairing and the token fold (as Slack's): the summary says who and which bot.
    expect(document.body.textContent).toContain("@the_owner · @ana_helper_bot");
    expect(document.body.textContent).not.toMatch(/\bT3\b|thread|webhook|long poll/iu);
  });

  it("the detail's Pairing fold opens at #telegram-pairing: the token's fingerprint and @name, Disconnect", async () => {
    world.hash = "telegram-pairing";
    await render();
    expect($("channels-detail")?.getAttribute("data-surface")).toBe("telegram");
    expect($("channels-fingerprints")?.textContent).toBe("7000000001:…abcd · @ana_helper_bot");
    expect($("channels-disconnect")).not.toBeNull();
    expect(document.body.textContent).toContain("Revoke the token at @BotFather to finish.");
  });

  it("on a phone the pairing step has Open in Telegram, no QR", async () => {
    world.mode = "phone";
    world.telegram = normalizeTelegramView({ ...TELEGRAM, principal: null, enabled: false });
    await render();
    await click($("channels-telegram-connect"));
    expect($("channels-pair-code")?.textContent).toBe("482913");
    expect($("channels-pair-open-telegram")?.getAttribute("href")).toBe("https://t.me/ana_helper_bot?start=482913");
    expect($("channels-pair-qr")).toBeNull();
  });

  it("a code made earlier: Open in Telegram to the bot's chat, and Get a new code", async () => {
    world.telegram = normalizeTelegramView({ ...TELEGRAM, principal: null, enabled: false, pairing: { state: "open", expiresAt: new Date(Date.now() + 300_000).toISOString() } });
    await render();
    await click($("channels-telegram-connect"));
    expect($("channels-pair-earlier")?.textContent).toContain("You made a code earlier. Send it to @ana_helper_bot");
    expect($("channels-pair-open-telegram")?.getAttribute("href")).toBe("https://t.me/ana_helper_bot");
    expect($("channels-pair-new-code")).not.toBeNull();
    expect(world.pairings).toBe(0);
  });

  it("a contested pairing: Waiting for pairing, then Start over makes a new code and shows it", async () => {
    world.telegram = normalizeTelegramView({ ...TELEGRAM, principal: null, enabled: false, pairing: { state: "contested", expiresAt: new Date(Date.now() + 60_000).toISOString() } });
    await render();
    expect($("channels-telegram-status")?.textContent).toBe("Waiting for pairing");
    await click($("channels-telegram-connect"));
    // Reopened on a contested code: it says so, it mints nothing on its own, and offers no Confirm.
    expect($("channels-pair-contested")?.textContent).toContain("Someone else sent this code; start over.");
    expect($("channels-pair-confirm")).toBeNull();
    expect(world.pairings).toBe(0);
    await click($("channels-pair-start-over"));
    expect(world.pairings).toBe(1);
    // The launcher still says contested until its next read: the newer code shows anyway.
    expect($("channels-pair-contested")).toBeNull();
    expect($("channels-pair-code")?.textContent).toBe("482913");
  });

  it("a deleted Bot: the first row says Not answering, never On", async () => {
    world.hash = "telegram";
    world.telegram = normalizeTelegramView({ ...TELEGRAM, bot: { botId: "gone-bot", name: "Old Ana", gone: true } });
    await render();
    const first = $("channels-enabled");
    expect(first?.textContent).toContain("Not answering");
    expect(first?.textContent).toContain("Old Ana was deleted");
    // Said once: the title, not again in its line.
    expect(first?.textContent?.match(/Not answering/gu)?.length).toBe(1);
    expect(first?.textContent).not.toMatch(/^On/u);
    expect($("channels-enabled-row")).toBeNull();
    // Paused, it is the switch again (to turn it back on).
    await act(async () => root?.unmount());
    document.body.innerHTML = "";
    world.telegram = normalizeTelegramView({ ...TELEGRAM, enabled: false, bot: { botId: "gone-bot", name: "Old Ana", gone: true } });
    await render();
    expect($("channels-enabled-row")).not.toBeNull();
  });

  it("the In Telegram fold says photos arrive compressed", async () => {
    world.hash = "telegram-messages";
    await render();
    expect($("channels-photos")?.textContent).toContain("Photos arrive compressed: send one as a file to keep the original.");
  });

  it("an older launcher's dim Telegram row: Update OpenBots to connect Telegram.", async () => {
    world.slackOnly = true;
    await render();
    expect($("channels-row-telegram")?.textContent).toContain("Update OpenBots to connect Telegram.");
    expect(document.body.textContent).not.toContain("launcher");
  });

  it("the held dialog: one count for its line and its button, the same title as the continue page", async () => {
    world.hash = "telegram";
    world.telegram = normalizeTelegramView({ ...TELEGRAM, session: { ...TELEGRAM.session, armed: false, reason: "idle", held: 1 } });
    world.held = [{ key: "k1", text: "hi", at: "2026-10-22T09:00:00.000Z", waitingFor: "session", files: [] }];
    await render();
    await click($("channels-continue"));
    const dialog = $("channels-held-dialog");
    expect(dialog?.textContent).toContain("Continue in Telegram");
    expect(dialog?.textContent).toContain("This message came in");
    expect($("channels-held-send")?.textContent).toBe("Send it");
    expect(dialog?.textContent).toContain("Not now");
    await act(async () => root?.unmount());
    document.body.innerHTML = "";
    world.held = [...world.held, { key: "k2", text: "there", at: "2026-10-22T09:01:00.000Z", waitingFor: "bot", files: [] }];
    await render();
    await click($("channels-continue"));
    expect($("channels-held-dialog")?.textContent).toContain("These 2 messages came in");
    expect($("channels-held-send")?.textContent).toBe("Send them");
  });
});

describe("the connect sheet across md, and its Bot pick (QA M2 P3-6, design notes)", () => {
  const type = async (element: HTMLElement | null, value: string) => {
    const input = element as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("keeps the pairing step (and its code) when the sheet turns from a dialog into a drawer and back", async () => {
    world.telegram = normalizeTelegramView({ surface: "telegram" });
    world.primary = "ana";
    await render();
    await click($("channels-telegram-connect"));
    expect($("channels-connect-sheet")?.getAttribute("data-step")).toBe("0");
    await type($("channels-telegram-token"), "7000000001:AAabc");
    await click($("channels-telegram-transit"));
    await click($("channels-save-tokens"));
    expect($("channels-pair-code")?.textContent).toBe("482913");
    expect(world.pairings).toBe(1);
    world.mode = "phone";
    await rerender();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect($("channels-botfather-steps")).toBeNull();
    expect($("channels-pair-code")?.textContent).toBe("482913");
    expect($("channels-connect-sheet")?.getAttribute("data-step")).toBe("1");
    world.mode = "desktop";
    await rerender();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect($("channels-pair-code")?.textContent).toBe("482913");
    // No second code for the same opening.
    expect(world.pairings).toBe(1);
  });

  it("goes on to pairing, with its code, when saving the token opens the channel's own page under the sheet", async () => {
    world.hash = "telegram";
    world.telegram = normalizeTelegramView({ surface: "telegram" });
    world.savesTo = normalizeTelegramView({ ...TELEGRAM, principal: null });
    world.primary = "ana";
    await render();
    await click($("channels-telegram-connect"));
    await type($("channels-telegram-token"), "7000000001:AAabc");
    await click($("channels-telegram-transit"));
    await click($("channels-save-tokens"));
    expect($("channels-section")).toBeNull();
    expect($("channels-pair-code")?.textContent).toBe("482913");
    expect(world.pairings).toBe(1);
  });

  it("with several Bots picks the primary one, so Save isn't silently off", async () => {
    world.telegram = normalizeTelegramView({ surface: "telegram" });
    world.primary = "scout";
    await render();
    await click($("channels-telegram-connect"));
    expect($("channels-telegram-bot-picker")?.textContent).toContain("Scout");
    expect($("channels-telegram-bot-picker-needed")).toBeNull();
  });

  it("with several Bots and no primary one says Pick a Bot", async () => {
    world.telegram = normalizeTelegramView({ surface: "telegram" });
    await render();
    await click($("channels-telegram-connect"));
    expect($("channels-telegram-bot-picker-needed")?.textContent).toBe("Pick a Bot to go on.");
    expect(($("channels-save-tokens") as HTMLButtonElement | null)?.disabled).toBe(true);
  });
});
