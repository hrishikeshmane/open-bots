/**
 * Dictate into a composer: T3's `VoiceInputController` (client-runtime) over one of two engines,
 * chosen at each start by bot-kit's `resolveDictationRoute`:
 *
 *   server   T3 web's PCM capture, the recording transcribed by the OpenBots server (serverSpeech.ts),
 *            then tidied by the server's text model ("Cleaning it up", skippable). The default.
 *   browser  the browser's speech recognition (webSpeech.ts), only when the server can't: no speech
 *            support or unreachable, or its model not downloaded and setup put off ("Not now").
 *
 * The draft is the composer's text and caret, owned by its draft key. An edit made while it listened
 * stays, and what was heard goes in after it (the controller maps the caret onto the edited text, as
 * in T3 web). Dictation only ever writes the draft through `commit`. It sends only when this
 * device turned on "Send when you let go" (Settings › Voice) and a held ⌘D was let go: then, once
 * what was heard is in the draft, it calls the composer's own `onReleaseSend` (releaseSend.ts says
 * exactly when; never after a tap, a keystroke or a click). Language and microphone are this
 * device's (voicePrefs).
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
import { requestMicrophone } from "@open-bots/bot-ui/voice/requestMicrophone";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type RefObject } from "react";

import { t3 } from "../../connection/client";
import { useActiveEnvironment } from "../../connection/hooks";
import { runCommand } from "../../lib/commands";
import { toast } from "../../lib/toast";
import { allowVoiceConsent, voiceConsentGiven } from "./consentStore";
import { liveRecording } from "./liveRecording";
import { canCapturePcm, createServerCapture, declineServerSetup, downloadServerModel, noteCleanupFailed, probeServerSpeech, serverSpeechState, useServerSpeech } from "./serverSpeech";
import { onVoiceStop } from "./stopSignal";
import { microphoneToOpen } from "./microphones";
import { addedWords, isTakeoverKey, RELEASE_SEND_OFF, stepReleaseSend, type ReleaseSendEvent, type ReleaseSendState } from "./releaseSend";
import { useDictationShortcut } from "./useDictationShortcut";
import { readVoicePrefs, useVoicePrefs } from "./voicePrefs";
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
  /** Writes the draft and the caret with it: after what was added, or where the person has moved it since. */
  readonly commit: (text: string, selection: { readonly start: number; readonly end: number }) => void;
  readonly disabled?: boolean | undefined;
  /** The composer's field: ⌘D goes to the composer that has the focus. */
  readonly field?: RefObject<HTMLElement | null> | undefined;
  /** The composer's send, for "Send when you let go" (called after the transcript is in the draft). */
  readonly onReleaseSend?: (() => void) | undefined;
}

/** What the composer's sheet asks before listening: a browser route's consent, or the server's model download. */
export type PendingConsent = { readonly kind: ConsentKind; readonly plan: SpeechPlan } | { readonly kind: "server-setup" };

type Engine = "server" | "browser";

interface Session {
  readonly binding: WebSpeechBinding;
  readonly controller: VoiceInputController;
  /** One step of Send when you let go (releaseSend.ts). */
  readonly release: (event: ReleaseSendEvent) => void;
  /** The latest target and server, read by the controller's callbacks. */
  live: { target: DictationTarget; run: number; engine: Engine; locale: string; environmentId: EnvironmentId | null; release: ReleaseSendState; releaseSend: boolean };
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
  const prefs = useVoicePrefs();
  // Bumped when a held dictation should send now: the effect below calls the newest onReleaseSend.
  const [releaseDue, setReleaseDue] = useState(0);
  const supported = dictationOffered({ server: server.status, canCapture, browserSpeech, setupDeclined: server.setupDeclined });

  const [session] = useState<Session>(() => {
    const live: Session["live"] = { target, run: 0, engine: "server", locale: "auto", environmentId, release: RELEASE_SEND_OFF, releaseSend: false };
    const release = (event: ReleaseSendEvent) => {
      const next = stepReleaseSend(live.release, event, live.releaseSend);
      live.release = next.state;
      if (next.send) setReleaseDue((count) => count + 1);
    };
    let controller: VoiceInputController | null = null;
    const binding = new WebSpeechBinding({ ...(scope ? { scope } : {}), onStatus: (status) => void controller?.handleRecorderStatus(status) });
    const capture = createServerCapture({
      environmentId: () => live.environmentId,
      locale: () => live.locale,
      onDurationLimit: () => void controller?.stop(),
      onError: (message) => void controller?.interruptRecording({ message }),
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
        return { ownerKey: current.target.ownerKey, text, selection };
      },
      commitDraft: (text, selection) => {
        release({ type: "commit", added: addedWords(live.target.text, text) });
        live.target.commit(text, selection);
      },
      onStateChange: (next) => {
        if (next.phase === "idle") release({ type: "finished" });
        if (next.phase === "error") release({ type: "cancel" });
        // Before the render it schedules: the pill reads the start time when it shows the clock.
        if (next.phase === "recording") liveRecording.recording(performance.now());
        if (next.phase === "idle" || next.phase === "error") liveRecording.end();
        setControllerState(next);
      },
    });
    return { binding, controller, live, release };
  });
  const { controller, binding } = session;
  session.live.environmentId = environmentId;
  session.live.releaseSend = prefs.releaseSend && target.onReleaseSend !== undefined;
  // Drops what hasn't reached the controller yet (the server asked, a consent asked, a pack downloading).
  const dropPending = useCallback(() => {
    session.live.run += 1;
    session.release({ type: "cancel" });
    setConsent(null);
    setLocal(null);
    if (!voiceInputBlocksSubmission(controller.currentState)) liveRecording.end();
  }, [controller, session]);

  useLayoutEffect(() => {
    session.live.target = target;
  });

  // Send when you let go: a keystroke or a click from the press on means you took over the draft.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (session.live.release.phase !== "off" && isTakeoverKey(event)) session.release({ type: "input" });
    };
    const onPointer = () => {
      if (session.live.release.phase !== "off") session.release({ type: "input" });
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, [session]);

  // After the render that put the transcript in the draft: the composer's send sees it.
  useEffect(() => {
    if (releaseDue > 0) session.live.target.onReleaseSend?.();
  }, [releaseDue, session]);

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
      // The microphone chosen in Settings › Voice, when it is plugged in; else the default, quietly.
      const chosen = await microphoneToOpen(readVoicePrefs().microphone.id);
      const microphone = chosen === "" ? null : await requestMicrophone(chosen).catch(() => null);
      if (token !== session.live.run) {
        microphone?.getTracks().forEach((track) => track.stop());
        return;
      }
      setLocal(null);
      session.live.engine = "browser";
      binding.configure({ lang, local: plan.local, microphone });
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
          session.release({ type: "cancel" });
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
            session.release({ type: "cancel" });
            setConsent({ kind: plan.consent, plan });
            return;
          }
          await runBrowser(plan, lang, byKeyboard);
          return;
        }
        case "none":
          session.release({ type: "cancel" });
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
  const onHold = useCallback(
    (event: { readonly type: "press" | "release" | "blur"; readonly at: number }) => session.release(event.type === "blur" ? { type: "input" } : { type: event.type, at: event.at }),
    [session],
  );
  useDictationShortcut({ available: supported && target.disabled !== true, phase: state.phase, start, stop, cancel, field: target.field, onHold });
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
