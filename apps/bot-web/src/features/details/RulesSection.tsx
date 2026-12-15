/**
 * Rules (saved approval rules, docs/hld/saved-rules.md): each "Always allow" this Bot has, with
 * the exact bytes it matches (monospace, never a summary: Fable round 1), the card it came from,
 * how often it ran and when last, and Revoke. A rule a lost Deny paused shows Resume. A store the
 * launcher can't vouch for (broken, or an altered audit) answers nothing and says so here. Shown
 * only with a paired launcher.
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { RULE_DAILY_CAP, visibleRuleBytes, type SavedRule } from "@open-bots/bot-kit/control";
import { ArrowRightIcon, FilePenIcon, GlobeIcon, MonitorIcon, SendIcon, ShieldCheckIcon, TerminalIcon, WaypointsIcon } from "lucide-react";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { RULE_DAILY_DELIVERIES } from "@open-bots/bot-kit/handoffs";

import { useHandoffBots } from "../chat/handoffBots";
import { useState } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useBotRules } from "../../lib/savedRules";
import { useSelectedBot } from "./useSelectedBot";
import { useDetailsAttention } from "./fold";
import { PaneNote, PaneSection, RowList, RowStatic } from "./ui";
import { useIsPhoneCredential } from "../../connection/control";

import { appLocale } from "@open-bots/bot-kit/locale";
/** A rule unused this long gets a hint (ageing is a hint in v1: Fable round 1, Q7). */
const UNUSED_HINT_MS = 90 * 24 * 60 * 60 * 1000;

const KIND_LABEL: Readonly<Record<string, string>> = { edit: "Edits to", command: "Runs", "web-host": "Fetches from", destination: "Sends to", handoff: "Hands off", "browser-site": "Opens in the browser" };

/**
 * The exact bytes a rule matches, with hidden and control characters spelled out. A destination
 * rule matches a salted id: its card's line (the exact text the user approved) is shown instead.
 */
export function ruleExact(rule: SavedRule): string {
  const host = typeof rule.match.host === "string" ? (rule.match.port === 443 || rule.match.port === 80 || rule.match.port === undefined ? rule.match.host : `${rule.match.host}:${rule.match.port}`) : null;
  const destination = rule.kind === "destination" ? (rule.label ?? `${String(rule.match.tool ?? "")} → ${String(rule.match.destinationId ?? "")}`) : null;
  const value = rule.match.path ?? rule.match.command ?? host ?? destination ?? rule.match.site ?? "";
  return visibleRuleBytes(String(value));
}

/** What a rule of this kind leaves open, said plainly on its row (Fable round 1: copy names the residual). */
export const RULE_SCOPE: Readonly<Record<string, string>> = {
  edit: "only this file, never another",
  command: "only this exact command, in this Bot's folder; the files it names may have changed since you approved it",
  "web-host": `any page on this host, and anything the Bot puts in the URL goes there; in a routine, at most ${RULE_DAILY_CAP} fetches a day, each pushed to you`,
  destination: `anything to this destination, without asking, up to ${RULE_DAILY_CAP} times a day; each send in a routine is pushed to you`,
  "browser-site": "pages on this site, without asking; sending data there still asks each time",
  handoff: `only handoffs from chats you started by typing, in this direction, up to ${RULE_DAILY_DELIVERIES} a day; never a routine's; every answer still waits for you`,
};

/** A handoff rule's row says what it does in one line; what it covers is in a tooltip (design review r1). */
const HANDOFF_SCOPE = "Only handoffs from chats you started by typing, in this direction. Never a routine's: those still ask. Every answer still waits for you.";

function HandoffRuleScope() {
  return (
    <span className="text-faint">
      {" · "}this rule sends up to {RULE_DAILY_DELIVERIES} a day ·{" "}
      <Tooltip>
        <TooltipTrigger
          render={<button className="underline decoration-dotted underline-offset-2 hover:text-foreground max-md:min-h-11" data-testid="rule-handoff-scope" type="button" />}
        >
          what it covers
        </TooltipTrigger>
        <TooltipPopup className="max-w-72">{HANDOFF_SCOPE}</TooltipPopup>
      </Tooltip>
    </span>
  );
}

/** A handoff rule's two Bots, by name with their faces and the direction; the exact ids it is bound to on hover (QA v0.2: names, not slugs). */
function HandoffRuleHeading(props: { readonly rule: SavedRule; readonly from: string }) {
  const { identityOf } = useHandoffBots();
  const to = String(props.rule.match.to ?? "");
  const a = identityOf(props.from);
  const b = identityOf(to);
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5" data-from={props.from} data-testid="rule-handoff" data-to={to} title={visibleRuleBytes(`${props.from} → ${to}`)}>
      <BotAvatar color={a.color} label={a.name} shape={a.shape} size={16} />
      <span className="font-medium text-foreground">{a.name}</span>
      <ArrowRightIcon aria-label="hands off to" className="size-3 text-muted-foreground/70" />
      <BotAvatar color={b.color} label={b.name} shape={b.shape} size={16} />
      <span className="font-medium text-foreground">{b.name}</span>
    </span>
  );
}

/** The kind's icon. */
export function RuleKindIcon(props: { readonly kind: string }) {
  return props.kind === "edit" ? <FilePenIcon /> : props.kind === "command" ? <TerminalIcon /> : props.kind === "web-host" ? <GlobeIcon /> : props.kind === "destination" ? <SendIcon /> : props.kind === "handoff" ? <WaypointsIcon /> : props.kind === "browser-site" ? <MonitorIcon /> : <ShieldCheckIcon />;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(appLocale(), { month: "short", day: "numeric", year: "numeric" }) : null);

/** One rule: its kind and exact bytes, uses, where it came from, Revoke (and Resume when paused). `bot`: the Bot's name, in the all-Bots view. */
export function RuleRow(props: { readonly rule: SavedRule; readonly onRevoke: () => Promise<string | null>; readonly onResume: () => Promise<string | null>; readonly nowMs: number; readonly bot?: string | undefined; readonly botSlug?: string | undefined }) {
  const { rule } = props;
  // A phone may revoke a rule (narrowing), never resume one (that's the computer's: admin scope).
  const phone = useIsPhoneCredential();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setError(await action());
    setBusy(false);
  };
  const last = rule.lastUsedAt ?? rule.createdAt;
  const stale = Date.parse(last) > 0 && props.nowMs - Date.parse(last) > UNUSED_HINT_MS;
  const used = rule.uses === 0 ? "Not used yet" : `Used ${rule.uses} ${rule.uses === 1 ? "time" : "times"}, last ${day(rule.lastUsedAt)}`;
  return (
    <div data-rule-id={rule.id} data-testid="rule-row" role="listitem">
      <RowStatic
        end={
          <span className="flex items-center gap-1">
            {rule.suspended && !phone ? (
              <Button data-testid="rule-resume" disabled={busy} onClick={() => void act(props.onResume)} size="compact" variant="ghost">
                Resume
              </Button>
            ) : null}
            <Button data-testid="rule-revoke" disabled={busy} onClick={() => void act(props.onRevoke)} size="compact" variant="ghost">
              Revoke
            </Button>
          </span>
        }
        heading={
          rule.kind === "handoff" && props.botSlug ? (
            <HandoffRuleHeading from={props.botSlug} rule={rule} />
          ) : (
            <span className="block">
              {props.bot ? <span className="font-medium text-foreground">{props.bot} · </span> : null}
              <span className="text-muted-foreground">{KIND_LABEL[rule.kind] ?? rule.kind} </span>
              <span className="font-mono text-xs break-all whitespace-normal">{ruleExact(rule)}</span>
            </span>
          )
        }
        icon={<RuleKindIcon kind={rule.kind} />}
        subtitle={
          <>
            {rule.suspended ? <span className="text-warning-foreground">{rule.suspended.reason === "deny-race" ? "Paused: it answered a card before your Deny. " : "Paused. "}</span> : null}
            {used} · saved {day(rule.createdAt)} from a card
            {stale ? <span className="text-faint"> · not used in 90 days: revoke it if you no longer need it</span> : null}
            {rule.kind === "handoff" ? <HandoffRuleScope /> : RULE_SCOPE[rule.kind] ? <span className="text-faint"> · {RULE_SCOPE[rule.kind]}</span> : null}
          </>
        }
        wrapSubtitle
      />
      {error ? <p className="px-3 pb-2 text-xs text-error-foreground sm:px-4">{error}</p> : null}
    </div>
  );
}

/**
 * What about a Bot's rules needs you, in words for the panel's Needs you row ("A rule is paused"),
 * else null: a paused rule, or a store that answers nothing.
 */
export function rulesAttention(rules: ReturnType<typeof useBotRules>): string | null {
  if (rules.status === "off" || rules.status === "loading") return null;
  if (rules.status === "error" || rules.view?.status === "broken") return "The rules can't be read";
  const paused = (rules.view?.rules ?? []).filter((rule) => Boolean(rule.suspended)).length;
  return paused === 0 ? null : paused === 1 ? "A rule is paused" : `${paused} rules are paused`;
}

/** The panel's report of the rules (DetailsAttentionContext), for its Needs you row. */
export function RulesAttention(props: { readonly slug: string }) {
  useDetailsAttention("details.rules", rulesAttention(useBotRules(props.slug)));
  return null;
}

export function RulesSection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  const slug = state.status === "ready" ? state.bot.slug : null;
  const rules = useBotRules(slug);
  const [nowMs] = useState(() => Date.now());
  const list = rules.view?.rules ?? [];
  if (state.status !== "ready" || rules.status === "off") return null;
  // Quiet at rest: no rules, nothing to say (the safety line above already says the Bot's level).
  if (rules.status !== "error" && rules.view?.status !== "broken" && list.length === 0) return null;
  return (
    // Under the Rules page's own title and its safety line: what this card holds.
    <PaneSection data-testid="details-rules" title="Saved rules">
      {rules.status === "error" ? (
        <PaneNote className="text-error-foreground">Couldn't read the rules: {rules.error}</PaneNote>
      ) : rules.view?.status === "broken" ? (
        <PaneNote className="text-error-foreground" data-testid="rules-broken">
          These rules answer nothing until this is fixed: {rules.view.problem}
        </PaneNote>
      ) : null}
      {rules.status === "loading" ? (
        <PaneNote>Reading rules…</PaneNote>
      ) : list.length === 0 ? (
        <PaneNote data-testid="rules-empty">No saved rules. "Always allow" on a card saves one, for exactly what the card showed.</PaneNote>
      ) : (
        <RowList label="Saved rules" variant="divided">
          {list.map((rule) => (
            <RuleRow botSlug={slug ?? undefined} key={rule.id} nowMs={nowMs} onResume={() => rules.resume(rule.id)} onRevoke={() => rules.revoke(rule.id)} rule={rule} />
          ))}
        </RowList>
      )}
    </PaneSection>
  );
}
