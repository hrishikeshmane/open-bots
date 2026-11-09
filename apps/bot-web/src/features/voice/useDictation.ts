/**
 * Dictate into a composer: T3's `VoiceInputController` (client-runtime) over one of two engines,
 * chosen at each start by bot-kit's `resolveDictationRoute`:
 *
 *   server   T3 web's PCM capture, the recording transcribed by the OpenBots server (serverSpeech.ts),
 *            then tidied by the server's text model ("Cleaning it up", skippable). The default.
 *   browser  the browser's speech recognition (webSpeech.ts), only when the server can't: no speech
 *            support or unreachable, or its model not downloaded and setup put off ("Not now").
 *
 * The draft is the composer's text and caret, owned by its draft key; every edit bumps a revision,
 * so a draft that changed while it listened is left alone (the controller's "stale"). Dictation
 * only ever writes the draft through `commit`: it never sends.
 *
 * Stops: the draft key changes (ownerChanged), the tab is hidden (appMovedToBackground), the route
 * changes (stopSignal), the composer goes away (dispose). ⌘D starts it too (useDictationShortcut).
 * Before the first browser-route listen on this device the person allows where the audio goes
 * (ConsentSheet, consentStore); before the first server-route listen on a server without its
 * model, the same sheet offers the download ("server-setup").
 */
import { dictationOffered, resolveDictationRoute, resolveVoiceComposerPresentation, type ConsentKind } from "@open-bots/bot-kit/voice";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { VoiceInputController, voiceInputBlocksSubmission, voiceInputFreezesEditor, type VoiceInputState, type VoiceRecorder } from "@open-bots/t3-adapter/voice";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type RefObject } from "react";

import { t3 } from "../../connection/client";
import { useActiveEnvironment } from "../../connection/hooks";
import { runCommand } from "../../lib/commands";
import { toast } from "../../lib/toast";
import { allowVoiceConsent, voiceConsentGiven } from "./consentStore";
import { liveRecording } from "./liveRecording";
import { canCapturePcm, createServerCapture, declineServerSetup, downloadServerModel, noteCleanupFailed, probeServerSpeech, serverSpeechState, useServerSpeech } from "./serverSpeech";
import { onVoiceStop } from "./stopSignal";
import { useDictationShortcut } from "./useDictationShortcut";
import { dictationLanguage, dictationSupported, installSpeechPack, microphonePermission, speechAvailability, WebSpeechBinding, type SpeechPlan, type SpeechScope } from "./webSpeech";

const IDLE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const STARTING: VoiceInputState = { phase: "preparing", error: null, errorAction: null };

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
  /** The composer's field: ⌘D goes to the composer that has the focus. */
  readonly field?: RefObject<HTMLElement | null> | undefined;
}

/** What the composer's sheet asks before listening: a browser route's consent, or the server's model download. */
export type PendingConsent = { readonly kind: ConsentKind; readonly plan: SpeechPlan } | { readonly kind: "server-setup" };

type Engine = "server" | "browser";

interface Session {
  readonly binding: WebSpeechBinding;
  readonly controller: VoiceInputController;
  /** The latest target and server, read by the controller's callbacks. */
  live: { target: DictationTarget; revision: number; run: number; engine: Engine; locale: string; environmentId: EnvironmentId | null };
}

export function useDictation(target: DictationTarget, options: { readonly scope?: SpeechScope } = {}) {
  const scope = options.scope;
  const environmentId = useActiveEnvironment()?.environmentId ?? null;
  const server = useServerSpeech(environmentId);
  const [browserSpeech] = useState(() => dictationSupported(scope));
  const [canCapture] = useState(canCapturePcm);
  const [controllerState, setControllerState] = useState<VoiceInputState>(IDLE);
  // Before the controller runs: asking the server, the consent's tap, a speech pack downloading, or a failure.
  const [local, setLocal] = useState<VoiceInputState | null>(null);
  const [consent, setConsent] = useState<PendingConsent | null>(null);
  const supported = dictationOffered({ server: server.status, canCapture, browserSpeech, setupDeclined: server.setupDeclined });

  const [session] = useState<Session>(() => {
    const live: Session["live"] = { target, revision: 0, run: 0, engine: "server", locale: "auto", environmentId };
    let controller: VoiceInputController | null = null;
    const binding = new WebSpeechBinding({ ...(scope ? { scope } : {}), onStatus: (status) => void controller?.handleRecorderStatus(status) });
    const capture = createServerCapture({
      environmentId: () => live.environmentId,
      locale: () => live.locale,
      onDurationLimit: () => void controller?.stop(),
      onError: (message) => void controller?.interruptRecording(message),
    });
    const engine = (): VoiceRecorder => (live.engine === "server" ? capture.recorder : binding.recorder);
    const recorder: VoiceRecorder = {
      get uri() {
        return engine().uri;
      },
      prepareToRecordAsync: (signal) => engine().prepareToRecordAsync(signal),
      record: (recording) => engine().record(recording),
      stop: () => engine().stop(),
    };
    controller = new VoiceInputController({
      // A recording the server failed to transcribe is kept: the next tap tries it again.
      retryFailedRecording: true,
      recorder,
      getTranscriber: () => (live.engine === "server" ? capture.transcriber : binding.transcriber),
      // The capture's getUserMedia asks for the microphone itself; the controller names a refusal.
      requestPermission: () => (live.engine === "server" ? Promise.resolve({ granted: true, canAskAgain: true }) : microphonePermission(scope)),
      configureRecording: async () => undefined,
      releaseRecording: async () => {
        if (live.engine === "server") capture.cancelRecording();
      },
      deleteRecording: (uri) => (uri.startsWith("voice:") ? binding.forget(uri) : capture.deleteRecording(uri)),
      postProcess: (transcript, { signal, draft }) => {
        const environmentId = live.environmentId;
        if (live.engine !== "server" || environmentId === null || serverSpeechState(environmentId).cleanupFailed) return null;
        return runCommand(t3.voice.cleanUp, { environmentId, transcript, draft: { text: draft.text, selection: draft.selection }, signal }).then((result) => {
          if (result.ok) return result.value;
          throw result.cause;
        });
      },
      onPostProcessingError: () => {
        // Once per server and session: after that, what was heard goes in as it is.
        if (live.environmentId !== null) noteCleanupFailed(live.environmentId);
        toast({ title: "Couldn't tidy up what you said", description: "It went in as heard. OpenBots won't try again until you reload." });
      },
      readDraft: () => {
        const current = live;
        const text = current.target.text;
        const selection = current.target.readSelection() ?? { start: text.length, end: text.length };
        return { ownerKey: current.target.ownerKey, text, selection, revision: current.revision };
      },
      commitDraft: (text, selection) => live.target.commit(text, selection),
      onStateChange: (next) => {
        // Before the render it schedules: the pill reads the start time when it shows the clock.
        if (next.phase === "recording") liveRecording.recording(performance.now());
        if (next.phase === "idle" || next.phase === "error") liveRecording.end();
        setControllerState(next);
      },
    });
    return { binding, controller, live };
  });
  const { controller, binding } = session;
  session.live.environmentId = environmentId;
  // Drops what hasn't reached the controller yet (the server asked, a consent asked, a pack downloading).
  const dropPending = useCallback(() => {
    session.live.run += 1;
    setConsent(null);
    setLocal(null);
    if (!voiceInputBlocksSubmission(controller.currentState)) liveRecording.end();
  }, [controller, session]);

  // Every edit is a new revision (T3's createVoiceInputTarget): a draft edited mid-listen stays as it is.
  useLayoutEffect(() => {
    session.live.revision += 1;
    session.live.target = target;
  }, [session, target.text]);
  useLayoutEffect(() => {
    session.live.target = target;
  });

  // Ask the server once (shared by every composer), so the mic shows only where a route exists.
  useEffect(() => {
    if (environmentId !== null && canCapture) void probeServerSpeech(environmentId);
  }, [canCapture, environmentId]);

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

  /** The browser's route: its consent first (once per device), a speech pack downloaded when that's what was allowed. */
  const runBrowser = useCallback(
    async (plan: SpeechPlan, lang: string, byKeyboard: boolean) => {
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
      session.live.engine = "browser";
      binding.configure({ lang, local: plan.local });
      liveRecording.start({ metered: false, byKeyboard });
      await controller.start();
    },
    [binding, controller, scope, session],
  );

  const start = useCallback(
    async (how?: { readonly byKeyboard?: boolean }) => {
      const byKeyboard = how?.byKeyboard === true;
      if (session.live.target.disabled) return;
      if (voiceInputBlocksSubmission(controller.currentState)) return;
      const environmentId = session.live.environmentId;
      const token = ++session.live.run;
      setConsent(null);
      let status: Awaited<ReturnType<typeof probeServerSpeech>> = "unreachable";
      if (canCapture && environmentId !== null) {
        // The pill shows at once ("Starting") while the server says what it can do.
        liveRecording.start({ metered: true, byKeyboard });
        setLocal(STARTING);
        status = await probeServerSpeech(environmentId, true);
        if (token !== session.live.run) return;
      }
      const route = resolveDictationRoute({ server: status, canCapture, browserSpeech, setupDeclined: environmentId !== null && serverSpeechState(environmentId).setupDeclined });
      switch (route.kind) {
        case "server":
          setLocal(null);
          session.live.engine = "server";
          session.live.locale = route.locale;
          liveRecording.start({ metered: true, byKeyboard });
          await controller.start();
          return;
        case "setup":
          liveRecording.end();
          setLocal(null);
          setConsent({ kind: "server-setup" });
          return;
        case "browser": {
          liveRecording.end();
          setLocal(null);
          const lang = dictationLanguage(scope);
          const plan = await speechAvailability(lang, scope);
          if (plan === null || token !== session.live.run) return;
          if (plan.consent !== null && !voiceConsentGiven(plan.consent)) {
            setConsent({ kind: plan.consent, plan });
            return;
          }
          await runBrowser(plan, lang, byKeyboard);
          return;
        }
        case "none":
          liveRecording.end();
          setLocal({ phase: "error", error: route.reason, errorAction: null });
          return;
      }
    },
    [browserSpeech, canCapture, controller, runBrowser, scope, session],
  );

  /**
   * The sheet's primary button: Allow (a browser route: its tap downloads a speech pack, when that
   * is what was asked), or for the server's setup Download, then Start dictating once it's ready.
   */
  const allowConsent = useCallback(() => {
    const pending = consent;
    if (pending === null) return;
    if (pending.kind === "server-setup") {
      const environmentId = session.live.environmentId;
      if (environmentId === null) return;
      if (serverSpeechState(environmentId).setup === null) {
        setConsent(null);
        void start();
        return;
      }
      void downloadServerModel(environmentId);
      return;
    }
    allowVoiceConsent(pending.kind);
    setConsent(null);
    void runBrowser(pending.plan, dictationLanguage(scope), false);
  }, [consent, runBrowser, scope, session, start]);

  /** Not now: the sheet closes. Put off the server's setup, the browser's speech is the fallback this session. */
  const declineConsent = useCallback(() => {
    const environmentId = session.live.environmentId;
    if (consent?.kind === "server-setup" && environmentId !== null && serverSpeechState(environmentId).setup?.downloading !== true) declineServerSetup(environmentId);
    dropPending();
  }, [consent, dropPending, session]);

  /** Done while it listens; Skip while it cleans up (the transcript goes in as heard). */
  const stop = useCallback(() => (controller.currentState.phase === "post-processing" ? controller.skipPostProcessing() : controller.stop()), [controller]);
  const cancel = useCallback(() => {
    dropPending();
    controller.cancel();
    liveRecording.end();
  }, [controller, dropPending]);

  const state = local ?? controllerState;
  useDictationShortcut({ available: supported && target.disabled !== true, phase: state.phase, start, stop, cancel, field: target.field });
  // The clock is the pill's own (DictateControl reads liveRecording), so the composer doesn't re-render while it listens.
  const presentation = useMemo(() => resolveVoiceComposerPresentation(state, 0), [state]);
  return {
    supported,
    state,
    presentation,
    /** T3's voiceInputFreezesEditor: the field is read-only while it listens. */
    freezesEditor: voiceInputFreezesEditor(state),
    blocksSubmission: voiceInputBlocksSubmission(state),
    consent,
    start,
    stop,
    cancel,
    allowConsent,
    declineConsent,
  };
}

export type Dictation = ReturnType<typeof useDictation>;
