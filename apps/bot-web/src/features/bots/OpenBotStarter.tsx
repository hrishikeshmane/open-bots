/**
 * OpenBot, the first Bot (first-run UX; bot-kit `OPENBOT_TEMPLATE`, `bots/firstRun.ts`): a fresh
 * install opens into OpenBot's chat, not an empty Home. Mounted once in the shell, it makes OpenBot
 * when a pairing lands on Home or setup (`/`, `/welcome`) with the directory read and no Bot in it
 * (connection/firstRun.ts `openBotOffered`, once per page), this browser never made one (prefs
 * `welcome.openBotAt`), and the launcher knows no owner's name (Settings › General sets it), so once
 * one is set, a deleted OpenBot is not made again by itself in any browser: Home offers it on a tap
 * (FirstBotOffer). The launcher keeps no record that a Bot was ever made, and the first run asks no
 * names, so one deleted before a name was set comes back in a browser that never made it.
 * On the computer only (a phone can't create a Bot). Nothing is sent: OpenBot's first messages are
 * OpenBots' own scripted rows, and its first model turn is the owner's first message.
 */
import { draftFromTemplate, OPENBOT_TEMPLATE, planNewBot } from "@open-bots/bot-kit/bots";
import { openBotStartBlock, type OpenBotStartBlock } from "@open-bots/bot-kit/readiness";
import { toast } from "~/lib/toast";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";
import { botPath } from "../../app/shell/selection";

import { CREATED_WITH } from "../../app/version";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { createBot, useBotDirectory } from "../../lib/bots";
import { readPrefs, usePrefs, writePrefs } from "../../lib/prefs";
import { openBotOffered, takeOpenBotOffer } from "../connection/firstRun";
import { useBotProviderChoices } from "./providers";
import { errorSentence } from "../../lib/errorSentence";

/** Where a first visit lands: only there does OpenBot get made and opened. */
const LANDINGS = new Set(["/", "/welcome"]);

/**
 * The automatic OpenBot in this page: not offered (no pairing landed here, or it was spent),
 * offered by a pairing, being made, made (until the directory lists it), or failed (Home and setup
 * stop waiting; Home then offers it on a tap). One attempt per page load: a second mount or tab
 * render shares it; a failure is not retried by itself.
 */
type Phase = { readonly kind: "idle" | "making" | "failed" } | { readonly kind: "made"; readonly slug: string };
let phase: Phase = { kind: "idle" };
let attempt: Promise<string | null> | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const setPhase = (next: Phase) => {
  phase = next;
  for (const listener of listeners) listener();
};

/**
 * Whether OpenBot is about to be made here (Home and setup show a quiet wait instead), and `start`
 * to make it. Not while anything else is unknown. `canStart` and `startNow`: the same OpenBot made
 * on a tap (Home with no Bots, after the first one was deleted: v0.7 "one path to a first Bot");
 * `block` says why it can't be made now (bot-kit `openBotStartBlock`), null when it can.
 */
export function useOpenBotStart(): {
  readonly due: boolean;
  readonly start: () => Promise<string | null>;
  readonly canStart: boolean;
  readonly block: OpenBotStartBlock | null;
  readonly startNow: () => Promise<string | null>;
} {
  const phone = useIsPhoneCredential();
  const directory = useBotDirectory();
  const prefs = usePrefs();
  const providers = useBotProviderChoices(directory.environmentId);
  const now = useSyncExternalStore(subscribe, () => phase);
  const block = openBotStartBlock({
    phone,
    directoryReady: directory.status === "ready" && directory.environmentId !== null && directory.root !== null,
    botCount: directory.records.length,
    hasModel: providers.defaultModel !== null,
    providersLoaded: providers.loaded,
    bots: providers.bots,
  });
  const canStart = block === null;
  // Only on the landing a pairing opens, once per browser (`start` then asks the launcher whether
  // the install was set up before); and until the made one shows in the directory, so no
  // "No Bots yet" flashes between its creation and its listing.
  const due = canStart && (now.kind === "making" || now.kind === "made" || (now.kind === "idle" && openBotOffered() && prefs.welcome.openBotAt === null));
  const make = async (): Promise<string | null> => {
    const control = launcherControlClient();
    const model = providers.defaultModel;
    const { environmentId, root } = directory;
    if (!canStart || control === null || model === null || environmentId === null || root === null) return null;
    try {
      const template = OPENBOT_TEMPLATE;
      const draft = draftFromTemplate(template, { model, avatar: template.avatar });
      const plan = planNewBot({
        draft,
        template,
        context: { root, taken: directory.taken, now: new Date().toISOString(), createdWith: CREATED_WITH, driver: providers.driverOf(model.instanceId) },
      });
      const result = await createBot({ environmentId, control, plan, firstRun: true });
      if (!result.ok) {
        toast({ type: "error", title: "Couldn't set up OpenBot", description: result.error });
        setPhase({ kind: "failed" });
        return null;
      }
      // Recorded once it exists: another tab or a reload never makes a second one.
      if (readPrefs().welcome.openBotAt === null) writePrefs({ welcome: { openBotAt: new Date().toISOString() } });
      setPhase({ kind: "made", slug: result.value.slug });
      return result.value.slug;
    } catch (cause) {
      toast({ type: "error", title: "Couldn't set up OpenBot", description: errorSentence(cause) });
      setPhase({ kind: "failed" });
      return null;
    }
  };
  const start = () => {
    if (attempt !== null) return attempt;
    if (!due) return Promise.resolve(null);
    takeOpenBotOffer();
    setPhase({ kind: "making" });
    attempt = setUpBefore().then((before) => {
      if (!before) return make();
      setPhase({ kind: "idle" });
      return null;
    });
    return attempt;
  };
  const startNow = () => {
    if (manual !== null) return manual;
    manual = make().finally(() => {
      manual = null;
    });
    return manual;
  };
  return { due, start, canStart, block, startNow };
}

/**
 * Whether this install was set up before, as far as the launcher can say: its first Bot was made
 * once, or it has the owner's name (Settings › General saves it). An older launcher without the
 * route, or one that doesn't answer, says nothing: a fresh install still opens into OpenBot.
 */
async function setUpBefore(): Promise<boolean> {
  const owner = await launcherControlClient()?.owner.get();
  return owner?.ok === true && (owner.value.openBotMade === true || owner.value.name !== null);
}

/** A tap's OpenBot while it is being made (a second tap waits on the same one). */
let manual: Promise<string | null> | null = null;

/** The shell overlay: makes OpenBot on a first landing and, from Home, opens its chat. Renders nothing. */
export function OpenBotStarter() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();
  const router = useRouter();
  const { due, start } = useOpenBotStart();
  const landing = LANDINGS.has(pathname);
  const records = useBotDirectory().records;
  // Made and listed: from here an install without Bots is one whose Bots were deleted.
  useEffect(() => {
    const now = phase;
    if (now.kind === "made" && records.some((record) => record.slug === now.slug)) setPhase({ kind: "idle" });
  }, [records]);
  useEffect(() => {
    if (!due || !landing) return;
    void start().then((slug) => {
      // Still on Home (the owner didn't go elsewhere meanwhile): into its chat. Setup opens it
      // itself when it closes, so a setup on screen is never pulled away mid-step.
      if (slug !== null && router.state.location.pathname === "/") {
        writePrefs({ welcome: { seenAt: readPrefs().welcome.seenAt ?? new Date().toISOString() } });
        void navigate({ to: botPath(slug), replace: true });
      }
    });
    // `start` is new every render; `due` and the landing decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due, landing]);
  return null;
}
