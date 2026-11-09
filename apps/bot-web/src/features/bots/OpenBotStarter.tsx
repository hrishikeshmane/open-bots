/**
 * OpenBot, the first Bot (first-run UX; bot-kit `OPENBOT_TEMPLATE`, `bots/firstRun.ts`): an
 * install with no Bots opens into OpenBot's chat, not an empty Home. Mounted once in the shell, it
 * makes OpenBot the first time this browser lands on Home or setup (`/`, `/welcome`) with the
 * directory read and no Bot in it, and opens its chat. Once per browser (prefs
 * `welcome.openBotAt`): a Bot deleted later is not made again by itself: Home then offers OpenBot on a tap (FirstBotOffer).
 * On the computer only (a phone can't create a Bot). Nothing is sent: OpenBot's first messages are
 * OpenBots' own scripted rows, and its first model turn is the owner's first message.
 */
import { draftFromTemplate, OPENBOT_TEMPLATE, planNewBot } from "@open-bots/bot-kit/bots";
import { toast } from "~/lib/toast";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";

import { CREATED_WITH } from "../../app/version";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { createBot, useBotDirectory } from "../../lib/bots";
import { readPrefs, usePrefs, writePrefs } from "../../lib/prefs";
import { useBotProviderChoices } from "./providers";
import { errorSentence } from "../../lib/errorSentence";

/** Where a first visit lands: only there does OpenBot get made and opened. */
const LANDINGS = new Set(["/", "/welcome"]);

/** One attempt per page load: a second mount or tab render shares it; a failure is not retried by itself. */
let attempt: Promise<string | null> | null = null;
/** It failed in this page: Home and setup stop waiting (Home then offers the templates). */
let failed = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const markFailed = () => {
  failed = true;
  for (const listener of listeners) listener();
};

/**
 * Whether OpenBot is about to be made here (Home and setup show a quiet wait instead), and `start`
 * to make it. Not while anything else is unknown. `canStart` and `startNow`: the same OpenBot made
 * on a tap (Home with no Bots, after the first one was deleted: v0.7 "one path to a first Bot").
 */
export function useOpenBotStart(): { readonly due: boolean; readonly start: () => Promise<string | null>; readonly canStart: boolean; readonly startNow: () => Promise<string | null> } {
  const phone = useIsPhoneCredential();
  const directory = useBotDirectory();
  const prefs = usePrefs();
  const providers = useBotProviderChoices(directory.environmentId);
  const gaveUp = useSyncExternalStore(subscribe, () => failed);
  const canStart = !phone && directory.status === "ready" && directory.records.length === 0 && directory.environmentId !== null && directory.root !== null && providers.defaultModel !== null;
  const due = canStart && !gaveUp && prefs.welcome.openBotAt === null;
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
        markFailed();
        return null;
      }
      // Recorded once it exists: another tab or a reload never makes a second one.
      if (readPrefs().welcome.openBotAt === null) writePrefs({ welcome: { openBotAt: new Date().toISOString() } });
      return result.value.slug;
    } catch (cause) {
      toast({ type: "error", title: "Couldn't set up OpenBot", description: errorSentence(cause) });
      markFailed();
      return null;
    }
  };
  const start = () => {
    if (attempt !== null) return attempt;
    if (!due) return Promise.resolve(null);
    attempt = make();
    return attempt;
  };
  const startNow = () => {
    if (manual !== null) return manual;
    manual = make().finally(() => {
      manual = null;
    });
    return manual;
  };
  return { due, start, canStart, startNow };
}

/** A tap's OpenBot while it is being made (a second tap waits on the same one). */
let manual: Promise<string | null> | null = null;

/** The shell overlay: makes OpenBot on a first landing and opens its chat. Renders nothing. */
export function OpenBotStarter() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();
  const router = useRouter();
  const { due, start } = useOpenBotStart();
  const landing = LANDINGS.has(pathname);
  useEffect(() => {
    if (!due || !landing) return;
    void start().then((slug) => {
      // Still on Home or setup (the owner didn't go elsewhere meanwhile): into its chat.
      if (slug !== null && LANDINGS.has(router.state.location.pathname)) {
        writePrefs({ welcome: { seenAt: readPrefs().welcome.seenAt ?? new Date().toISOString() } });
        void navigate({ to: `/bots/${slug}`, replace: true });
      }
    });
    // `start` is new every render; `due` and the landing decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due, landing]);
  return null;
}
