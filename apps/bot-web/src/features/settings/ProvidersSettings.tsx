/**
 * Settings › Models and usage, after T3's Providers settings (_chat.settings.providers.tsx, ProviderSettingsPanel):
 * one row per provider the Bots run on, T3's list row (bot-ui `ProviderRow`: icon, name, status dot,
 * "Signed in · Amazon Bedrock") with the one action that moves it on, and what it opens to: its
 * readiness checks (they left Advanced › Diagnostics). Over them, Usage: the figure the account
 * menu shows (its plan, the share used, when it resets) and the Bots' tokens over 7 days. A signed-in
 * provider whose account isn't that one has its own usage under its row. The server's own Claude
 * and Codex (always off here) are the last fold. While the Bots' Claude needs you, its row holds
 * setup's own Connect Claude card (onboarding/ConnectClaude, install-ux's flow), never a second one:
 * the card is the way to sign in (Claude Code's own terminal sign-in is its "Try another way"), so
 * the Bots login check it stands for is left out under it. Signed in with Claude.ai, the row has a
 * quiet Sign in again (where a refused turn's Sign in lands, focused): the same card and sign-in.
 * While Claude refuses the sign-in T3 still reads as there (the launcher remembers a refused turn),
 * the row says "Sign-in refused" and the same Sign in again is the way.
 */
import { useAtomValue } from "@effect/atom-react";
import { botsClaudeNeed, builtinProviderChecks, claudeLoginLabel, codexWarningsOf, providerRows, SIGN_IN_REFUSED_SUMMARY, type ProviderRow as ProviderRowModel, type ReadinessReport } from "@open-bots/bot-kit/readiness";
import { Button } from "@open-bots/bot-ui/components/button";
import { ClaudeAI, OpenAI } from "@open-bots/bot-ui/components/Icons";
import { ProviderRow } from "@open-bots/bot-ui/components/ProviderRow";
import { BOTS_PROVIDER_INSTANCE_ID, CODEX_BOTS_INSTANCE_ID, type EnvironmentId } from "@open-bots/t3-adapter";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { t3 } from "../../connection/client";
import { useIsPhoneCredential } from "../../connection/control";
import { ProviderUsage } from "../account/PlanCard";
import { usePlan } from "../account/usePlan";
import { launcherInfo } from "../connection/launcher";
import { PHONE_TAP } from "../connection/ui";
import { ConnectClaude, openSignInTab } from "../onboarding/ConnectClaude";
import { ActionButton, CheckRow } from "../onboarding/ReadinessChecklist";
import { useReadiness } from "../onboarding/useReadiness";
import { Fold, PILL, Section, useTargeted } from "./rows";

const instanceOf = (provider: ProviderRowModel["id"]) => (provider === "codex" ? CODEX_BOTS_INSTANCE_ID : BOTS_PROVIDER_INSTANCE_ID);

function RowAction(props: { readonly row: ProviderRowModel; readonly environmentId: EnvironmentId | null; readonly httpBaseUrl: string | null }) {
  const { row } = props;
  if (row.action === null) return null;
  // Sign in is the setup wizard's sign-in step: the command to copy, and it moves on by itself.
  if (row.action === "sign-in") {
    return (
      <Button className={PILL} data-testid={`provider-${row.id}-sign-in`} render={<Link to="/welcome" />} size="xs">
        Sign in
      </Button>
    );
  }
  const item = row.checks.find((check) => check.action === row.action);
  return item ? <ActionButton environmentId={props.environmentId} httpBaseUrl={props.httpBaseUrl} item={item} /> : null;
}

function ProviderEntry(props: {
  readonly row: ProviderRowModel;
  readonly report: ReadinessReport;
  readonly info: ReturnType<typeof launcherInfo>;
  readonly environmentId: EnvironmentId | null;
  readonly httpBaseUrl: string | null;
  readonly targeted: boolean;
  readonly usage: boolean;
  /** Setup's Connect Claude card, while it has something to do. */
  readonly connect?: ReactNode;
  /** Signed in: a quiet Sign in again (it opens the card above), and whether one just finished. */
  readonly signInAgain?: { readonly start: () => void; readonly done: boolean };
  /** The row was closed: a sign-in-again card it held goes too. */
  readonly onClose?: () => void;
}) {
  const { row } = props;
  const [open, setOpen] = useState(row.needsYou || props.targeted);
  // A link that names it (#claude, #codex), or a check of its that starts needing you, opens it.
  useEffect(() => {
    if (props.targeted || row.needsYou) setOpen(true);
  }, [props.targeted, row.needsYou]);
  // Where a refused turn's Sign in lands: its Sign in again takes the focus, so Return signs in.
  const againButton = useRef<HTMLButtonElement>(null);
  const canSignInAgain = props.signInAgain !== undefined;
  useEffect(() => {
    if (props.targeted && canSignInAgain) againButton.current?.focus({ preventScroll: true });
  }, [props.targeted, canSignInAgain]);
  const openChange = (next: boolean) => {
    setOpen(next);
    if (!next) props.onClose?.();
  };
  // The card is the sign-in: the Bots login check (its terminal way) isn't repeated under it. Nor
  // a sign-in Claude refused under the row's own Sign in again (the row says it).
  const refused = row.checks.some((check) => check.id === "bots-login" && check.action === "sign-in-again");
  const checks = props.connect || (refused && props.signInAgain) ? row.checks.filter((check) => check.id !== "bots-login") : row.checks;
  const codexWarnings = row.id === "codex" ? codexWarningsOf(props.report.warnings) : [];
  return (
    <div className="min-w-0 scroll-mt-4" id={row.id}>
      <ProviderRow
        // Open, its checks below carry the same button: once is enough.
        action={
          props.connect ? (
            open ? null : (
              <Button className={PILL} data-testid={`provider-${row.id}-connect`} onClick={() => setOpen(true)} size="xs">
                Connect
              </Button>
            )
          ) : open && row.action !== "sign-in" ? null : (
            <RowAction environmentId={props.environmentId} httpBaseUrl={props.httpBaseUrl} row={row} />
          )
        }
        data-testid={`provider-${row.id}`}
        detail={row.detail}
        displayName={row.title}
        headline={row.headline}
        icon={row.id === "claude" ? <ClaudeAI aria-hidden className="size-5 shrink-0" /> : <OpenAI aria-hidden className="size-5 shrink-0 text-foreground" />}
        onOpenChange={openChange}
        open={open}
        status={row.dot}
      >
        {props.connect ? <div className="mb-3 min-w-0">{props.connect}</div> : null}
        {props.signInAgain && !props.connect ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Button className={PHONE_TAP} data-testid={`provider-${row.id}-sign-in-again`} onClick={props.signInAgain.start} ref={againButton} size="xs" variant="outline">
              Sign in again
            </Button>
            {props.signInAgain.done ? (
              <span className="text-13 text-muted-foreground max-md:text-14" data-testid={`provider-${row.id}-signed-in-again`} role="status">
                Signed in again.
              </span>
            ) : (
              <span className="text-13 text-muted-foreground max-md:text-14">{refused ? SIGN_IN_REFUSED_SUMMARY : "If a Bot asks you to sign in again."}</span>
            )}
          </div>
        ) : null}
        <ul className="overflow-hidden rounded-xl border border-border-soft bg-surface" data-testid={`provider-${row.id}-checks`}>
          {checks.map((item) => (
            <CheckRow codexWarnings={codexWarnings} environmentId={props.environmentId} httpBaseUrl={props.httpBaseUrl} info={props.info} item={item} key={item.id} />
          ))}
        </ul>
      </ProviderRow>
      {props.usage && props.environmentId !== null ? (
        <div className="px-3 pb-3.5 sm:px-4">
          <ProviderUsage environmentId={props.environmentId} provider={{ id: row.id, instanceId: instanceOf(row.id) }} />
        </div>
      ) : null}
    </div>
  );
}

export function ProvidersSettings() {
  const { report, probe, environment } = useReadiness();
  const environmentId = environment?.environmentId ?? null;
  const httpBaseUrl = environment?.httpBaseUrl ?? null;
  const claude = useAtomValue(t3.bots.providerStatusAtom(environmentId));
  const codex = useAtomValue(t3.bots.codexProviderStatusAtom(environmentId));
  const rows = providerRows(report, { claude, codex });
  const claudeNeed = botsClaudeNeed(claude);
  const info = launcherInfo(probe);
  const targeted = { claude: useTargeted("claude"), codex: useTargeted("codex") };
  // The account Usage shows above; another provider's own usage goes under its row.
  const shownInstance = usePlan(environmentId).meter?.account.instanceId ?? BOTS_PROVIDER_INSTANCE_ID;
  const builtins = builtinProviderChecks(report);
  const allOff = builtins.length > 0 && builtins.every((item) => item.status === "off");
  // Sign in again (signed in with Claude.ai, on the computer, with the launcher answering): the tab
  // its click opens, until the card says it is done.
  const phone = useIsPhoneCredential();
  const [again, setAgain] = useState<{ readonly tab: Window | null } | null>(null);
  const [signedInAgain, setSignedInAgain] = useState(false);
  const canSignInAgain = claudeNeed === "ready" && claudeLoginLabel(claude) === "Claude.ai" && info !== null && !phone;
  const loginCommand = info?.loginCommand ?? "claude";
  const claudeCard =
    claudeNeed !== "ready" && claudeNeed !== "checking" ? (
      <ConnectClaude environmentId={environmentId} loginCommand={loginCommand} need={claudeNeed} otherWayAtOnce />
    ) : again !== null && claudeNeed === "ready" ? (
      <ConnectClaude
        again={{
          tab: again.tab,
          onDone: (signedIn) => {
            setAgain(null);
            setSignedInAgain(signedIn);
          },
        }}
        environmentId={environmentId}
        loginCommand={loginCommand}
        need={claudeNeed}
        otherWayAtOnce
      />
    ) : null;
  return (
    <>
      <Section id="providers" title="Providers">
        {rows.map((row) => (
          <ProviderEntry
            environmentId={environmentId}
            httpBaseUrl={httpBaseUrl}
            info={info}
            key={row.id}
            report={report}
            row={row}
            targeted={targeted[row.id]}
            {...(row.id === "claude" && claudeCard !== null ? { connect: claudeCard } : {})}
            {...(row.id === "claude" && canSignInAgain
              ? {
                  signInAgain: {
                    start: () => {
                      setSignedInAgain(false);
                      setAgain({ tab: openSignInTab() });
                    },
                    done: signedInAgain,
                  },
                  onClose: () => setAgain(null),
                }
              : {})}
            // Usage once the provider is signed in: before that there is nothing to read (review S1).
            // Each provider shows its own account and its own Bots' tokens (CP-08), once.
            usage={environmentId !== null && row.headline.startsWith("Signed in") && instanceOf(row.id) !== shownInstance}
          />
        ))}
      </Section>
      {builtins.length > 0 ? (
        <Fold id="builtin-providers" summary={allOff ? "Off, so nothing here uses your own Claude or Codex" : null} title="Built-in providers">
          <div className="grid gap-2 px-3 py-3 sm:px-4">
            <p className="text-xs text-muted-foreground">The server's own, which Bots never use: OpenBots keeps them off.</p>
            <ul className="overflow-hidden rounded-xl border border-border-soft bg-surface">
              {builtins.map((item) => (
                <CheckRow codexWarnings={[]} environmentId={environmentId} httpBaseUrl={httpBaseUrl} info={info} item={item} key={item.id} />
              ))}
            </ul>
          </div>
        </Fold>
      ) : null}
    </>
  );
}
