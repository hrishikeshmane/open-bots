/**
 * Settings › General › Desktop app (settings-plus §1, #9 and #10): Open at login and the Quick ask
 * shortcut, through the desktop app's preload bridge (`~/lib/desktop` `desktopSettings`). Only in
 * the desktop app's main window: a browser, a popped-out chat or an older desktop build has no
 * group at all (absent, not disabled). The app checks every value again in its main process.
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { PowerIcon, ZapIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { acceleratorCaps, acceleratorFromKeys, desktopSettings, type DesktopSettingsBridge } from "../../lib/desktop";
import { Row, SECONDARY, Section, SwitchRow } from "./rows";

type LoginState = { readonly status: "loading" } | { readonly status: "ready"; readonly supported: boolean; readonly on: boolean; readonly error: string | null };
type QuickState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly accelerator: string; readonly registered: boolean; readonly defaultAccelerator: string; readonly note: string | null; readonly recording: boolean };

const caps = (accelerator: string, platform: string) => acceleratorCaps(accelerator, platform).join(platform === "darwin" ? "" : "+");

function Keys(props: { readonly accelerator: string; readonly platform: string }) {
  return (
    <span className="flex gap-1" data-testid="quick-ask-keys">
      {acceleratorCaps(props.accelerator, props.platform).map((key, index) => (
        <Kbd key={`${index}-${key}`}>{key}</Kbd>
      ))}
    </span>
  );
}

export function DesktopSettings(props: { readonly bridge?: DesktopSettingsBridge | null }) {
  const bridge = props.bridge === undefined ? desktopSettings() : props.bridge;
  return bridge === null ? null : <DesktopRows bridge={bridge} />;
}

function DesktopRows(props: { readonly bridge: DesktopSettingsBridge }) {
  const { bridge } = props;
  const [login, setLogin] = useState<LoginState>({ status: "loading" });
  const [quick, setQuick] = useState<QuickState>({ status: "loading" });

  useEffect(() => {
    let live = true;
    void bridge.getOpenAtLogin().then(
      (value) => live && setLogin({ status: "ready", supported: value.supported, on: value.on, error: null }),
      () => live && setLogin({ status: "ready", supported: false, on: false, error: null }),
    );
    void bridge.getQuickAsk().then(
      (value) => live && setQuick({ status: "ready", ...value, note: null, recording: false }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [bridge]);

  const toggleLogin = (on: boolean) => {
    if (login.status !== "ready") return;
    setLogin({ ...login, on, error: null });
    void bridge.setOpenAtLogin(on).then(
      (result) => setLogin({ status: "ready", supported: true, on: result.on, error: result.ok ? null : result.error }),
      () => setLogin({ status: "ready", supported: true, on: !on, error: "The app didn't answer. Try again." }),
    );
  };

  const apply = useCallback(
    (accelerator: string) => {
      void bridge.setQuickAsk(accelerator).then(
        (result) =>
          setQuick((previous) => {
            if (previous.status !== "ready") return previous;
            if (result.ok) return { ...previous, accelerator: result.accelerator, registered: true, note: null, recording: false };
            const still = caps(result.accelerator, bridge.platform);
            const note =
              result.reason === "taken"
                ? `${caps(accelerator, bridge.platform)} is taken by another app. ${still} still opens Quick ask.`
                : `That shortcut can't be used. ${still} still opens Quick ask.`;
            return { ...previous, accelerator: result.accelerator, note, recording: false };
          }),
        () => setQuick((previous) => (previous.status === "ready" ? { ...previous, note: "The app didn't answer. Try again.", recording: false } : previous)),
      );
    },
    [bridge],
  );

  const recording = quick.status === "ready" && quick.recording;
  useEffect(() => {
    if (!recording) return;
    const onKey = (event: KeyboardEvent) => {
      // While listening, every key is the shortcut's: none reaches the dialog (Escape cancels here, not the dialog).
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        setQuick((previous) => (previous.status === "ready" ? { ...previous, recording: false, note: null } : previous));
        return;
      }
      const made = acceleratorFromKeys(event, bridge.platform);
      if (made.kind === "partial") return;
      if (made.kind === "refused") {
        setQuick((previous) => (previous.status === "ready" ? { ...previous, note: made.reason } : previous));
        return;
      }
      apply(made.accelerator);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [recording, bridge.platform, apply]);

  const showLogin = login.status === "ready" && login.supported;
  if (!showLogin && quick.status !== "ready") return null;
  return (
    <Section id="desktop-app" title="Desktop app">
      {showLogin ? (
        <SwitchRow
          checked={login.on}
          description={login.error ? <span className="text-warning-foreground">{login.error}</span> : "Start OpenBots when you sign in to this computer."}
          icon={PowerIcon}
          id="open-at-login"
          onCheckedChange={toggleLogin}
          testId="open-at-login"
          title="Open at login"
        />
      ) : null}
      {quick.status === "ready" ? (
        <Row
          control={
            <span className="flex items-center gap-2.5">
              {quick.recording ? <span className="text-[13px] text-muted-foreground">Press keys…</span> : <Keys accelerator={quick.accelerator} platform={bridge.platform} />}
              {quick.recording ? (
                <Button className={SECONDARY} data-testid="quick-ask-cancel" onClick={() => setQuick({ ...quick, recording: false, note: null })} size="xs" variant="ghost">
                  Cancel
                </Button>
              ) : (
                <>
                  {quick.accelerator !== quick.defaultAccelerator ? (
                    <Button className={SECONDARY} data-testid="quick-ask-reset" onClick={() => apply(quick.defaultAccelerator)} size="xs" variant="ghost">
                      Reset
                    </Button>
                  ) : null}
                  <Button className={SECONDARY} data-testid="quick-ask-change" onClick={() => setQuick({ ...quick, recording: true, note: null })} size="xs" variant="ghost">
                    Change
                  </Button>
                </>
              )}
            </span>
          }
          description={
            quick.note !== null ? (
              <span className="text-warning-foreground" data-testid="quick-ask-note" role="status">
                {quick.note}
              </span>
            ) : quick.recording ? (
              "Hold a modifier and press a key. Escape cancels."
            ) : !quick.registered ? (
              <span className="text-warning-foreground" data-testid="quick-ask-note">
                {caps(quick.accelerator, bridge.platform)} is taken by another app, so Quick ask has no shortcut now. Choose another.
              </span>
            ) : (
              "A message box over any app. Return sends it to the last Bot you chatted with; Escape hides it."
            )
          }
          icon={ZapIcon}
          id="quick-ask"
          testId="quick-ask"
          title="Quick ask"
        />
      ) : null}
    </Section>
  );
}
