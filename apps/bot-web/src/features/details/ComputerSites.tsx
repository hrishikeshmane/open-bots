/**
 * The Computer page's "Sites this Bot may use" (its saved browser-site rules, from "Allow for this
 * site" on a card) and Sign out's confirm (docs/hld/computer-use.md, phase 2).
 * The page is dark in both themes: everything takes the page's colours (`computer-*`), never the theme's.
 */
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useState } from "react";

import { COMPUTER_PILL as PILL } from "./computerPill";

/** One site the Bot may open without asking (a saved browser-site rule). */
export interface AllowedSite {
  readonly ruleId: string;
  readonly site: string;
}

/** "Sites this Bot may use", each with Remove: opening pages there doesn't ask; sending data still does. */
export function ComputerSites(props: { readonly sites: ReadonlyArray<AllowedSite>; readonly onRemove: (ruleId: string) => Promise<string | null> }) {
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
      <h2 className="m-0 text-[14px] font-normal text-computer-fg">Sites this Bot may use</h2>
      <ul className="m-0 grid list-none gap-1 p-0">
        {props.sites.map((entry) => (
          <li className="flex min-h-9 items-center justify-between gap-3 max-md:min-h-11" data-site={entry.site} data-testid="computer-site" key={entry.ruleId}>
            <span className="truncate text-computer-log">{entry.site}</span>
            <button className={cn(PILL, "text-computer-log")} data-testid="computer-site-remove" disabled={busy !== null} onClick={() => void remove(entry.ruleId)} type="button">
              {busy === entry.ruleId ? "Removing…" : "Remove"}
            </button>
          </li>
        ))}
      </ul>
      {error ? (
        <p className="m-0 text-[12.5px] text-computer-log" role="alert">
          {error}
        </p>
      ) : null}
      <p className="m-0 text-[12px] text-computer-faint">Opening pages there doesn't ask. Sending data still asks each time.</p>
    </section>
  );
}

/** Sign out's confirm, with "Also forget the sites this Bot may use" (off by default) when it has any. */
export function SignOutConfirm(props: { readonly botName: string; readonly sites: number; readonly busy: boolean; readonly onCancel: () => void; readonly onConfirm: (forgetSites: boolean) => void }) {
  const [forget, setForget] = useState(false);
  return (
    <div className="grid gap-2" data-testid="computer-sign-out-ask">
      <span className="text-computer-fg">Sign {props.botName} out of every site?</span>
      {props.sites > 0 ? (
        <label className="flex min-h-9 items-center gap-2.5 text-computer-log max-md:min-h-11">
          <Checkbox checked={forget} className="border-computer-faint bg-computer-glass dark:not-data-checked:bg-computer-glass" data-testid="signout-forget-sites" onCheckedChange={(checked) => setForget(checked === true)} />
          Also forget the sites this Bot may use
        </label>
      ) : null}
      <span className="flex flex-wrap items-center gap-2">
        <button className="h-9 rounded-full px-3 text-computer-log max-md:h-11" onClick={props.onCancel} type="button">
          Cancel
        </button>
        <button className="h-9 rounded-full bg-computer-glass px-3 font-semibold text-computer-fg disabled:opacity-50 max-md:h-11" data-testid="computer-sign-out-confirm" disabled={props.busy} onClick={() => props.onConfirm(props.sites > 0 && forget)} type="button">
          {props.busy ? "Signing out…" : "Sign out"}
        </button>
      </span>
    </div>
  );
}
