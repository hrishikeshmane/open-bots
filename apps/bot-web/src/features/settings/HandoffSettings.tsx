/**
 * Settings › Handoffs (docs/hld/handoffs-rooms.md §2.9): pause every handoff (queued ones wait),
 * and the daily caps (sent per Bot, received per Bot, one pair's direction; never above 50).
 * The launcher keeps them; a phone only reads (phase 1: the computer's).
 */
import type { HandoffSettings as Settings } from "@open-bots/bot-kit/handoffs";
import { MAX_HANDOFF_CAP } from "@open-bots/bot-kit/handoffs";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { useEffect, useMemo, useState } from "react";

import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { useLauncherBack } from "../../connection/launcherGate";
import { saveHandoffSettings, useHandoffSettings } from "../../lib/handoffs";
import { Fold, Folds, Row, SELECT, Section, SwitchRow } from "./rows";

const CHOICES = [1, 3, 5, 10, 20, 30, 50].filter((value) => value <= MAX_HANDOFF_CAP);
const CAPS: ReadonlyArray<{ readonly key: keyof Settings["caps"]; readonly title: string; readonly description: string }> = [
  { key: "sentPerBot", title: "Sent by one Bot", description: "Resets at midnight your time." },
  { key: "receivedPerBot", title: "Received by one Bot", description: "Also counts as its automatic work." },
  { key: "perPair", title: "Between two Bots", description: "Each direction on its own." },
];

export function HandoffSettings() {
  const control = useMemo(() => launcherControlClient(), []);
  const phone = useIsPhoneCredential();
  const [read, setSettings] = useState<Settings | null>(null);
  // The roster's Turn back on (or a Stop) changes the shared switch: this shows it at once.
  const settings = useHandoffSettings() ?? read;
  const [error, setError] = useState<string | null>(null);
  const back = useLauncherBack(settings === null && error !== null);
  const [ledgerWarning, setLedgerWarning] = useState<string | null>(null);
  useEffect(() => {
    if (control === null) return;
    let live = true;
    void control.handoffs.settingsView().then((result) => {
      if (!live) return;
      if (result.ok) {
        setSettings(result.value.settings);
        setLedgerWarning(result.value.ledgerWarning);
        setError(null);
      } else setError(result.error);
    });
    return () => {
      live = false;
    };
  }, [control, back]);
  if (control === null) return null;
  const save = async (patch: { readonly paused?: boolean; readonly caps?: Partial<Settings["caps"]> }) => {
    const result = await saveHandoffSettings(patch);
    if (result.ok) {
      setSettings(result.settings);
      setError(null);
    } else setError(result.error);
  };
  const caps = CAPS.map((cap) => (
    <Row
      control={
        <Select disabled={settings === null || phone} onValueChange={(value) => typeof value === "string" && void save({ caps: { [cap.key]: Number(value) } })} value={String(settings?.caps[cap.key] ?? "")}>
          <SelectTrigger aria-label={cap.title} className={SELECT} data-testid={`handoffs-cap-${cap.key}`} size="sm" variant="ghost">
            <SelectValue>{(value: string) => (value ? `${value} a day` : "…")}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {CHOICES.map((choice) => (
              <SelectItem key={choice} value={String(choice)}>
                {choice} a day
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
      description={cap.description}
      key={cap.key}
      title={cap.title}
    />
  ));
  return (
    <>
      <Section id="handoffs" title="Handoffs">
        <SwitchRow
          checked={settings?.paused === true}
          description={
            settings?.pausedBy === "stop"
              ? "Paused for all Bots when you stopped a Bot. Allowed handoffs wait until you turn this off."
              : "When on, Bots can't hand work to each other, in chats or group chats."
          }
          disabled={settings === null || phone}
          onCheckedChange={(paused) => void save({ paused })}
          testId="handoffs-paused"
          title="Pause handoffs"
        />
        {error ? (
          <p className="px-3 py-2 text-xs text-error-foreground sm:px-4" data-testid="handoffs-settings-error" role="alert">
            {error}
          </p>
        ) : phone ? (
          <p className="px-3 py-2 text-xs text-muted-foreground sm:px-4">Change these on your computer.</p>
        ) : null}
        {/* Quiet: nothing is wrong yet, but a busy install should hear of it before handoffs stop (QA v0.5). */}
        {ledgerWarning ? (
          <p className="px-3 py-2 text-xs text-muted-foreground sm:px-4" data-testid="handoffs-ledger-warning">
            {ledgerWarning}
          </p>
        ) : null}
      </Section>
      {/* The daily caps, each its own labelled row (a folded "20 · 20 · 10 a day" said nothing), behind one
          fold so Settings › Permissions stays under ten rows before a fold (quiet S-check). */}
      <Folds id="handoff-limits" title="Handoff limits">
        <Fold id="handoff-caps" title="Daily caps">
          {caps}
        </Fold>
      </Folds>
    </>
  );
}
