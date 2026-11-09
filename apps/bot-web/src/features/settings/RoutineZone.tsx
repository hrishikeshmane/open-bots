/**
 * Settings › Routines › Time zone: the install's zone (the owner's), kept by the launcher
 * (`~/lib/routineClock`). New routines and proposals use it; each routine can still name its own.
 * The first browser to see none saved its own; this changes it. Grok's plain select, by city
 * ("Los Angeles ⌄"), with a search field over the list (T3's FontFamilyPicker): the ~420 zones are
 * read on the first open, and a pick saves at once (Grok's settings have no Save).
 */
import { isTimeZone } from "@open-bots/bot-kit/routines";
import { Combobox, ComboboxEmpty, ComboboxItem, ComboboxList, ComboboxPopup, ComboboxSearchInput, ComboboxTrigger } from "@open-bots/bot-ui/components/combobox";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { browserTimeZone, installZone, setInstallZone, useRoutineClock } from "../../lib/routineClock";
import { NEEDS_CONTROLS, Row, SavedMark, Section, useSavedFlash } from "./rows";

/** A zone as a person reads it: "America/Los_Angeles" is Los Angeles, in America. */
interface ZoneOption {
  readonly id: string;
  readonly city: string;
  readonly region: string;
  /** Lowercased city, region and id, for the search field. */
  readonly search: string;
}

function zoneOption(id: string): ZoneOption {
  const parts = id.split("/");
  const city = (parts.at(-1) ?? id).replaceAll("_", " ");
  const region = parts.slice(0, -1).join(" / ").replaceAll("_", " ");
  return { id, city, region, search: `${city} ${region} ${id}`.toLowerCase() };
}

/** The list shows this many matches at most: typing narrows it (a 420-row list is slow to open). */
const SHOWN = 40;

/** Every zone by city (code-unit order: the names are ASCII, and ICU's collation costs ~30 ms cold). Built on the first open, once. */
let everyZone: ReadonlyArray<ZoneOption> | null = null;
const byCity = (a: ZoneOption, b: ZoneOption) => (a.city < b.city ? -1 : a.city > b.city ? 1 : 0);

/** The saved zone and this device's first, then every other zone by city. */
function zoneOptions(saved: string, browser: string): ReadonlyArray<ZoneOption> {
  everyZone ??= (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []).map(zoneOption).sort(byCity);
  const first = [...new Set([saved, browser])];
  return first.map(zoneOption).concat(everyZone.filter((option) => !first.includes(option.id)));
}

function matches(options: ReadonlyArray<ZoneOption>, query: string): ReadonlyArray<ZoneOption> {
  const words = query.trim().toLowerCase().replaceAll("_", " ").split(/\s+/).filter(Boolean);
  const found = words.length === 0 ? options : options.filter((option) => words.every((word) => option.search.includes(word)));
  return found.slice(0, SHOWN);
}

function ZonePicker(props: { readonly value: string; readonly disabled: boolean; readonly onPick: (zone: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState(false);
  const browser = browserTimeZone();
  const options = useMemo(() => (opened ? zoneOptions(props.value, browser) : []), [opened, props.value, browser]);
  const byId = useMemo(() => new Map(options.map((option) => [option.id, option])), [options]);
  const shown = useMemo(() => matches(options, query), [options, query]);
  const items = shown.map((option) => option.id);
  const current = zoneOption(props.value);
  return (
    <Combobox
      autoHighlight
      filteredItems={items}
      items={items}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setOpened(true);
          setQuery("");
        }
      }}
      onValueChange={(next) => {
        setOpen(false);
        if (typeof next === "string" && next !== props.value) props.onPick(next);
      }}
      open={open}
      value={props.value}
    >
      <ComboboxTrigger
        aria-label="Time zone for routines"
        className={cn(
          // Grok's plain select ("Follow system ⌄"), as the rows' ghost selects (./rows SELECT).
          "inline-flex min-h-8 max-w-72 min-w-0 items-center gap-1.5 rounded-lg px-2.5 text-[14px] text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-64 data-popup-open:bg-accent max-md:min-h-11 @max-[32rem]/settings-row:-ms-2.5",
        )}
        data-testid="routine-zone-setting"
        disabled={props.disabled}
        title={props.value}
      >
        <span className="min-w-0 truncate">{current.city}</span>
        <ChevronDownIcon aria-hidden className="-me-1 size-3.5 shrink-0 opacity-70" />
      </ComboboxTrigger>
      <ComboboxPopup align="end" className="flex w-72 flex-col">
        <ComboboxSearchInput aria-label="Search time zones" onChange={(event) => setQuery(event.target.value)} placeholder="Search cities…" value={query} />
        <ComboboxEmpty>No time zone matches.</ComboboxEmpty>
        <div className="flex max-h-72 min-h-0 flex-col">
          <ComboboxList>
            {(id: string) => {
              const option = byId.get(id) ?? zoneOption(id);
              return (
                <ComboboxItem hideIndicator key={id} value={id}>
                  <span className="min-w-0 flex-1 truncate">
                    {option.city}
                    {option.region ? <span className="ms-1.5 text-muted-foreground">{option.region}</span> : null}
                  </span>
                  {id === props.value ? <CheckIcon aria-hidden className="size-3.5 text-muted-foreground" /> : null}
                </ComboboxItem>
              );
            }}
          </ComboboxList>
        </div>
      </ComboboxPopup>
    </Combobox>
  );
}

export function RoutineZoneSection() {
  const clock = useRoutineClock();
  const info = "value" in clock ? clock.value : null;
  const saved = installZone(info);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, flash] = useSavedFlash();
  const browser = browserTimeZone();
  const save = async (zone: string) => {
    if (zone === saved || !isTimeZone(zone)) return;
    setBusy(true);
    setError(null);
    const result = await setInstallZone(zone);
    setBusy(false);
    if (result.ok) flash();
    else setError(result.error);
  };
  const off = clock.status === "no-control";
  return (
    <Section id="routines" title="Routines">
      <Row
        control={
          off ? null : (
            // The check sits just before the select, so the select's end lines up with the rows' selects.
            <div className="relative flex min-w-0 items-center">
              <SavedMark className="pointer-events-none absolute end-full me-1" shown={shown} testId="routine-zone-saved" />
              <ZonePicker disabled={busy} onPick={(zone) => void save(zone)} value={saved} />
            </div>
          )
        }
        description={
          off ? (
            NEEDS_CONTROLS
          ) : error ? (
            <span className="text-error-foreground" role="alert">
              {error}
            </span>
          ) : !isTimeZone(saved) ? (
            <span className="text-error-foreground">Pick a time zone: the saved one isn't one this browser knows.</span>
          ) : (info && info.serverTimeZone !== saved) || saved !== browser ? (
            // A line only when the zone differs from the server's or this device's.
            <>
              {info && info.serverTimeZone !== saved ? `The server is on ${zoneOption(info.serverTimeZone).city}.` : ""}
              {saved !== browser ? (
                <>
                  {info && info.serverTimeZone !== saved ? " " : ""}
                  <button className="underline underline-offset-2 hover:text-foreground max-md:min-h-11" data-testid="routine-zone-browser" disabled={busy} onClick={() => void save(browser)} type="button">
                    Use {zoneOption(browser).city}
                  </button>
                </>
              ) : null}
            </>
          ) : null
        }
        testId="routine-zone-row"
        title="Time zone"
      />
    </Section>
  );
}
