/**
 * The Computer page's "Sites this Bot may use" (its saved browser-site rules, from "Allow for this
 * site" on a card) and Sign out's confirm (docs/hld/computer-use.md, phase 2).
 * On the Computer page (dark in both themes) everything takes the page's colours (`computer-*`); in the panel's Computer tab (`tone="panel"`) the theme's.
 */
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useState } from "react";

import { TONE, type ComputerTone } from "./computerPill";

/** One site the Bot may open without asking (a saved browser-site rule). */
export interface AllowedSite {
  readonly ruleId: string;
  readonly site: string;
}

/** "Sites this Bot may use", each with Remove: opening pages there doesn't ask; sending data still does. */
export function ComputerSites(props: { readonly sites: ReadonlyArray<AllowedSite>; readonly onRemove: (ruleId: string) => Promise<string | null>; readonly tone?: ComputerTone }) {
  const tone = TONE[props.tone ?? "page"];
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (props.sites.length === 0) return null;
  const remove = async (ruleId: string) => {
    setBusy(ruleId);
    const refusal = await props.onRemove(ruleId);
    setBusy(null);
    setError(refusal);
  };
  return (
    <section aria-label="Sites this Bot may use" className="grid gap-1.5" data-testid="computer-sites">
      <h2 className={tone.heading}>Sites this Bot may use</h2>
      <ul className="m-0 grid list-none gap-1 p-0">
        {props.sites.map((entry) => (
          <li className="flex min-h-9 items-center justify-between gap-3 max-md:min-h-11" data-site={entry.site} data-testid="computer-site" key={entry.ruleId}>
            <span className={cn("truncate", tone.log)} title={entry.site}>{entry.site}</span>
            <button className={cn(tone.pill, tone.log)} data-testid="computer-site-remove" disabled={busy !== null} onClick={() => void remove(entry.ruleId)} type="button">
              {busy === entry.ruleId ? "Removing…" : "Remove"}
            </button>
          </li>
        ))}
      </ul>
      {error ? (
        <p className={cn("m-0 text-[12.5px]", tone.log)} role="alert">
          {error}
        </p>
      ) : null}
      <p className={cn("m-0 text-[12px]", tone.faint)}>Opening pages there doesn't ask. Sending data still asks each time.</p>
    </section>
  );
}

/** Sign out's confirm, with "Also forget the sites this Bot may use" (off by default) when it has any. */
export function SignOutConfirm(props: { readonly botName: string; readonly sites: number; readonly busy: boolean; readonly onCancel: () => void; readonly onConfirm: (forgetSites: boolean) => void; readonly tone?: ComputerTone }) {
  const [forget, setForget] = useState(false);
  const panel = props.tone === "panel";
  const tone = TONE[props.tone ?? "page"];
  return (
    <div className="grid gap-2" data-testid="computer-sign-out-ask">
      <span className={tone.fg}>Sign {props.botName} out of every site?</span>
      {props.sites > 0 ? (
        <label className={cn("flex min-h-9 items-center gap-2.5 max-md:min-h-11", tone.log)}>
          <Checkbox checked={forget} className={panel ? undefined : "border-computer-faint bg-computer-glass dark:not-data-checked:bg-computer-glass"} data-testid="signout-forget-sites" onCheckedChange={(checked) => setForget(checked === true)} />
          Also forget the sites this Bot may use
        </label>
      ) : null}
      <span className="flex flex-wrap items-center gap-2">
        <button className={cn("h-9 rounded-full px-3 max-md:h-11", tone.log, panel && "press outline-none hover:bg-pill focus-visible:ring-2 focus-visible:ring-ring")} onClick={props.onCancel} type="button">
          Cancel
        </button>
        <button className={cn(panel ? cn(tone.pill, "font-semibold text-error-foreground") : "h-9 rounded-full bg-computer-glass px-3 font-semibold text-computer-fg disabled:opacity-50 max-md:h-11")} data-testid="computer-sign-out-confirm" disabled={props.busy} onClick={() => props.onConfirm(props.sites > 0 && forget)} type="button">
          {props.busy ? "Signing out…" : "Sign out"}
        </button>
      </span>
    </div>
  );
}
