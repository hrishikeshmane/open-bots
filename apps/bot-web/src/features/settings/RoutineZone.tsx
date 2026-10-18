/**
 * Settings › Routines › Time zone: the install's zone (the owner's), kept by the launcher
 * (`~/lib/routineClock`). New routines and proposals use it; each routine can still name its own.
 * The first browser to see none saved its own; this changes it.
 */
import { isTimeZone } from "@open-bots/bot-kit/routines";
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useEffect, useId, useMemo, useState } from "react";

import { browserTimeZone, installZone, setInstallZone, useRoutineClock } from "../../lib/routineClock";
import { PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { Row, Section } from "./rows";

export function RoutineZoneSection() {
  const clock = useRoutineClock();
  const info = "value" in clock ? clock.value : null;
  const saved = installZone(info);
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = { input: useId(), zones: useId() };
  const zones = useMemo(() => (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []), []);
  useEffect(() => setText(saved), [saved]);
  const browser = browserTimeZone();
  const valid = isTimeZone(text);
  const save = async (zone: string) => {
    setBusy(true);
    setError(null);
    const result = await setInstallZone(zone);
    setBusy(false);
    if (!result.ok) setError(result.error);
  };
  return (
    <Section description="When routines run: on your clock, whatever the server's is." id="routines" title="Routines">
      <Row
        description={
          clock.status === "no-control"
            ? "Pair with this server's launcher to keep a time zone for routines."
            : `Routine times and proposals are ${saved} time unless a routine names its own zone.${info ? ` The server's clock is ${info.serverTimeZone}; OpenBots converts, daylight saving included.` : ""}`
        }
        testId="routine-zone-row"
        title="Time zone"
      >
        {clock.status === "no-control" ? null : (
          <div className="grid gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Time zone for routines"
                className={cn("w-64 max-sm:w-full", PHONE_INPUT)}
                data-testid="routine-zone-setting"
                id={ids.input}
                list={ids.zones}
                onChange={(event) => setText(event.target.value.trim())}
                spellCheck={false}
                value={text}
              />
              <datalist id={ids.zones}>
                {zones.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              <Button className={PHONE_TAP} data-testid="routine-zone-save" disabled={busy || !valid || text === saved} onClick={() => void save(text)} size="xs">
                Save
              </Button>
              {saved !== browser ? (
                <Button className={PHONE_TAP} disabled={busy} onClick={() => void save(browser)} size="xs" variant="ghost">
                  Use this browser's ({browser})
                </Button>
              ) : null}
            </div>
            {!valid ? <p className="text-xs text-error-foreground">Use a time zone like Europe/Berlin.</p> : null}
            {error ? (
              <p className="text-xs text-error-foreground" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        )}
      </Row>
    </Section>
  );
}
