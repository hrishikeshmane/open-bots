/**
 * Dictate into a composer: T3 mobile's `useVoiceInputController` shape over T3's
 * `VoiceInputController` (client-runtime), with the browser's speech recognition as its recorder
 * and transcriber (webSpeech.ts). The draft is the composer's text and caret, owned by its draft
 * key; every edit bumps a revision, so a draft that changed while it listened is left alone
 * (the controller's "stale"). Dictation only ever writes the draft through `commit`: it never sends.
 *
 * Stops: the draft key changes (ownerChanged), the tab is hidden (appMovedToBackground), the route
 * changes (stopSignal), the composer goes away (dispose). Before the first listen on this device
 * the person allows where the audio goes (ConsentSheet, consentStore); on-device needs nothing.
 */
import { resolveVoiceComposerPresentation, type ConsentKind } from "@open-bots/bot-kit/voice";
import { VOICE_RECORDING_LIMIT_SECONDS, VoiceInputController, voiceInputBlocksSubmission, voiceInputFreezesEditor, type VoiceInputState } from "@open-bots/t3-adapter/voice";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";

import { allowVoiceConsent, voiceConsentGiven } from "./consentStore";
import { onVoiceStop } from "./stopSignal";
import { dictationLanguage, dictationSupported, installSpeechPack, microphonePermission, speechAvailability, WebSpeechBinding, type SpeechPlan, type SpeechScope } from "./webSpeech";

const IDLE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

export interface DictationTarget {
  /** Whose draft this is (the composer's draft key): a new owner cancels a dictation. */
  readonly ownerKey: string;
  /** The draft's text now. */
  readonly text: string;
  /** The caret or selection in it (the field's), else the end. */
  readonly readSelection: () => { readonly start: number; readonly end: number } | null;
  /** Writes the draft (and puts the caret after what was added). */
  readonly commit: (text: string, selection: { readonly start: number; readonly end: number }) => void;
  readonly disabled?: boolean | undefined;
}

export interface PendingConsent {
  readonly kind: ConsentKind;
  readonly plan: SpeechPlan;
}

interface Session {
  readonly binding: WebSpeechBinding;
  readonly controller: VoiceInputController;
  /** The latest target, read by the controller's readDraft/commitDraft. */
  live: { target: DictationTarget; revision: number; run: number };
}

export function useDictation(target: DictationTarget, options: { readonly scope?: SpeechScope } = {}) {
  const scope = options.scope;
  const [supported] = useState(() => dictationSupported(scope));
  const [controllerState, setControllerState] = useState<VoiceInputState>(IDLE);
  // Before the controller runs: the consent's tap, a speech pack downloading, or its failure.
  const [local, setLocal] = useState<VoiceInputState | null>(null);
  const [consent, setConsent] = useState<PendingConsent | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const [session] = useState<Session>(() => {
    const live = { target, revision: 0, run: 0 };
    let controller: VoiceInputController | null = null;
    const binding = new WebSpeechBinding({ ...(scope ? { scope } : {}), onStatus: (status) => void controller?.handleRecorderStatus(status) });
    controller = new VoiceInputController({
      recorder: binding.recorder,
      getTranscriber: () => binding.transcriber,
      requestPermission: () => microphonePermission(scope),
      configureRecording: async () => undefined,
      releaseRecording: async () => undefined,
      deleteRecording: (uri) => binding.forget(uri),
      readDraft: () => {
        const current = live;
        const text = current.target.text;
        const selection = current.target.readSelection() ?? { start: text.length, end: text.length };
        return { ownerKey: current.target.ownerKey, text, selection, revision: current.revision };
      },
      commitDraft: (text, selection) => live.target.commit(text, selection),
      onStateChange: (next) => {
        setControllerState(next);
        setStartedAt(next.phase === "recording" ? Date.now() : null);
      },
    });
    return { binding, controller, live };
  });
  const { controller, binding } = session;
  // Drops what hasn't reached the controller yet (a consent asked, a pack downloading).
  const dropPending = useCallback(() => {
    session.live.run += 1;
    setConsent(null);
    setLocal(null);
  }, [session]);

  // Every edit is a new revision (T3's createVoiceInputTarget): a draft edited mid-listen stays as it is.
  useLayoutEffect(() => {
    session.live.revision += 1;
    session.live.target = target;
  }, [session, target.text]);
  useLayoutEffect(() => {
    session.live.target = target;
  });

  // Another draft (another chat): what was being dictated doesn't land in it.
  const [owner, setOwner] = useState(target.ownerKey);
  useEffect(() => {
    if (owner === target.ownerKey) return;
    setOwner(target.ownerKey);
    dropPending();
    controller.ownerChanged();
  }, [controller, dropPending, owner, target.ownerKey]);

  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState !== "hidden") return;
      dropPending();
      void controller.appMovedToBackground();
    };
    document.addEventListener("visibilitychange", hidden);
    const off = onVoiceStop(() => {
      dropPending();
      controller.cancel();
    });
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      off();
      controller.dispose();
      binding.release();
    };
  }, [binding, controller, dropPending]);

  // The status line's clock while it listens.
  useEffect(() => {
    if (startedAt === null) {
      setElapsedSeconds(0);
      return;
    }
    const tick = () => setElapsedSeconds(Math.min(VOICE_RECORDING_LIMIT_SECONDS, Math.max(0, Math.floor((Date.now() - startedAt) / 1000))));
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [startedAt]);

  const run = useCallback(
    async (plan: SpeechPlan, lang: string) => {
      const token = ++session.live.run;
      if (plan.install) {
        setLocal({ phase: "preparing", error: null, errorAction: null });
        const installed = await installSpeechPack(lang, scope);
        // Cancelled (or moved on) while it downloaded: nothing starts.
        if (token !== session.live.run) return;
        if (!installed) {
          setLocal({ phase: "error", error: "Couldn't download speech for this language. Try again later.", errorAction: "retry" });
          return;
        }
      }
      setLocal(null);
      binding.configure({ lang, local: plan.local });
      await controller.start();
    },
    [binding, controller, scope, session],
  );

  const start = useCallback(async () => {
    if (!supported || session.live.target.disabled) return;
    if (voiceInputBlocksSubmission(controller.currentState)) return;
    setLocal(null);
    const lang = dictationLanguage(scope);
    const token = ++session.live.run;
    const plan = await speechAvailability(lang, scope);
    if (plan === null || token !== session.live.run) return;
    if (plan.consent !== null && !voiceConsentGiven(plan.consent)) {
      setConsent({ kind: plan.consent, plan });
      return;
    }
    await run(plan, lang);
  }, [controller, run, scope, session, supported]);

  /** The consent sheet's Allow (its tap downloads a speech pack, when that's what was asked). */
  const allowConsent = useCallback(() => {
    const pending = consent;
    if (pending === null) return;
    allowVoiceConsent(pending.kind);
    setConsent(null);
    void run(pending.plan, dictationLanguage(scope));
  }, [consent, run, scope]);

  const declineConsent = useCallback(() => dropPending(), [dropPending]);

  const stop = useCallback(() => controller.stop(), [controller]);
  const cancel = useCallback(() => {
    dropPending();
    controller.cancel();
  }, [controller, dropPending]);

  const state = local ?? controllerState;
  const presentation = useMemo(() => resolveVoiceComposerPresentation(state, elapsedSeconds), [state, elapsedSeconds]);
  const busy = voiceInputBlocksSubmission(state);
  const freezes = voiceInputFreezesEditor(state);
  return {
    supported,
    state,
    presentation,
    elapsedSeconds,
    /** T3's voiceInputFreezesEditor: the field is read-only while it listens. */
    freezesEditor: freezes,
    blocksSubmission: busy,
    consent,
    start,
    stop,
    cancel,
    allowConsent,
    declineConsent,
  };
}

export type Dictation = ReturnType<typeof useDictation>;
