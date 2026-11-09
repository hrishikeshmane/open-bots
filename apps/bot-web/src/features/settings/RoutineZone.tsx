/**
 * Settings › Routines › Time zone: the install's zone (the owner's), kept by the launcher
 * (`~/lib/routineClock`). New routines and proposals use it; each routine can still name its own.
 * The first browser to see none saved its own; this changes it, saved on blur and Enter (Grok's
 * settings have no Save).
 */
import { isTimeZone } from "@open-bots/bot-kit/routines";
import { Input } from "@open-bots/bot-ui/components/input";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useEffect, useId, useMemo, useState } from "react";

import { browserTimeZone, installZone, setInstallZone, useRoutineClock } from "../../lib/routineClock";
import { PHONE_INPUT } from "../connection/ui";
import { Row, Section } from "./rows";

export function RoutineZoneSection() {
  const clock = useRoutineClock();
  const info = "value" in clock ? clock.value : null;
  const saved = installZone(info);
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listId = useId();
  const names = useMemo(() => (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []), []);
  useEffect(() => setText(saved), [saved]);
  const browser = browserTimeZone();
  const valid = isTimeZone(text);
  const save = async (zone: string) => {
    if (zone === saved || !isTimeZone(zone)) return;
    setBusy(true);
    setError(null);
    const result = await setInstallZone(zone);
    setBusy(false);
    if (!result.ok) setError(result.error);
  };
  const off = clock.status === "no-control";
  return (
    <Section id="routines" title="Routines">
      <Row
        control={
          off ? null : (
            <>
              <Input
                aria-label="Time zone for routines"
                className={cn("w-56 max-sm:w-full", PHONE_INPUT)}
                data-testid="routine-zone-setting"
                disabled={busy}
                list={listId}
                onBlur={(event) => void save(event.currentTarget.value.trim())}
                onChange={(event) => setText(event.target.value.trim())}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                  else if (event.key === "Escape" && text !== saved) {
                    // Only undoes the typing: the Settings modal stays open.
                    event.preventDefault();
                    event.stopPropagation();
                    setText(saved);
                  }
                }}
                spellCheck={false}
                value={text}
              />
              <datalist id={listId}>
                {names.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </>
          )
        }
        description={
          off ? (
            "Pair with this server's launcher to keep a time zone for routines."
          ) : error ? (
            <span className="text-error-foreground" role="alert">
              {error}
            </span>
          ) : !valid ? (
            <span className="text-error-foreground">Use a time zone like Europe/Berlin.</span>
          ) : (
            <>
              Routines run on this zone's time unless one names its own.
              {info && info.serverTimeZone !== saved ? ` The server is on ${info.serverTimeZone}.` : ""}
              {saved !== browser ? (
                <>
                  {" "}
                  <button className="underline underline-offset-2 hover:text-foreground max-md:min-h-11" data-testid="routine-zone-browser" disabled={busy} onClick={() => void save(browser)} type="button">
                    Use {browser}
                  </button>
                </>
              ) : null}
            </>
          )
        }
        testId="routine-zone-row"
        title="Time zone"
      />
    </Section>
  );
}
