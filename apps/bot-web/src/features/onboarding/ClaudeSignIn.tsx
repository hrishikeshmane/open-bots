/**
 * "Sign in to Claude" where the Bots' sign-in is what blocks them. In the desktop app it opens
 * Terminal running `claude` (`~/lib/desktop` `claudeSignIn`); anywhere else the caller's fallback
 * shows the command to copy. The Bots use the owner's own Claude Code sign-in, so that one login
 * is all it takes.
 */
import { Button } from "@open-bots/bot-ui/components/button";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect, useState } from "react";

import { providerSignIn, type SignInProvider } from "../../lib/desktop";
import { recheck } from "../connection/launcher";
import { PHONE_TAP } from "../connection/ui";

/** How often T3 is asked to probe the Bots' login while a sign-in may be under way. */
const LOGIN_PROBE_MS = 12_000;

/**
 * While `active` and the tab is visible, T3 is asked to probe the Bots' login every 12 s: a
 * sign-in in a terminal is nothing the launcher or T3 hears about by itself.
 */
export function useSignInProbe(environmentId: EnvironmentId | null, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void recheck(environmentId);
    }, LOGIN_PROBE_MS);
    return () => window.clearInterval(timer);
  }, [environmentId, active]);
}

/**
 * The desktop app's "Sign in to Claude", or `fallback` where this page can't open a Terminal.
 * `probes`: after the click, ask T3 again every 12 s (the setup wizard's sign-in step already does).
 */
export function ClaudeSignInAction(props: { readonly environmentId: EnvironmentId | null; readonly probes: boolean; readonly fallback: React.ReactNode; readonly provider?: SignInProvider }) {
  const provider = props.provider ?? "claude";
  const way = providerSignIn(provider);
  const [opened, setOpened] = useState(false);
  useSignInProbe(props.environmentId, props.probes && opened);
  if (way.kind === "copy") return <>{props.fallback}</>;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <Button
        className={PHONE_TAP}
        data-testid={`${provider}-sign-in`}
        onClick={() => {
          way.open();
          setOpened(true);
        }}
        size="xs"
      >
        {provider === "claude" ? "Sign in to Claude" : "Sign in to Codex"}
      </Button>
      {opened ? (
        <span className="text-[13px] text-muted-foreground max-md:text-[14px]" data-testid={`${provider}-sign-in-opened`} role="status">
          Terminal is open. Sign in there, and this page moves on by itself.
        </span>
      ) : null}
    </div>
  );
}
