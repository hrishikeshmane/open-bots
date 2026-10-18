/**
 * Settings → Rules (docs/hld/saved-rules.md §10): every Bot's saved approval rules in one list,
 * each with its Bot, kind, exact bytes, uses and Revoke (the same row as a Bot's own Rules
 * section). Read from the launcher per Bot with stored state; a Bot whose store is broken says so
 * (its rules answer nothing). Shown only with a paired launcher.
 */
import type { BotRulesView, ControlClient } from "@open-bots/bot-kit/control";
import { useCallback, useEffect, useMemo, useState } from "react";

import { launcherControlClient } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots/directory";
import { notifyRulesChanged, onRulesChanged } from "../../lib/savedRules";
import { RuleRow } from "../details/RulesSection";
import { RowList } from "../details/ui";
import { Section } from "./rows";

interface BotRules {
  readonly slug: string;
  readonly name: string;
  readonly view: BotRulesView | null;
  readonly error: string | null;
}

/** Every listed Bot's rules (Bots with no stored state have none and are skipped). */
export function useAllBotRules(control: ControlClient | null, bots: ReadonlyArray<{ readonly slug: string; readonly name: string }>) {
  // The rows with the Bots they were read for: another set of Bots is still being read.
  const [read, setRead] = useState<{ readonly key: string; readonly rows: ReadonlyArray<BotRules> } | null>(null);
  const [tick, setTick] = useState(0);
  const key = bots.map((bot) => `${bot.slug}\u0000${bot.name}`).join("\n");
  useEffect(() => {
    if (control === null) return;
    let live = true;
    void Promise.all(
      bots.map(async (bot): Promise<BotRules | null> => {
        const result = await control.rules.list(bot.slug);
        if (result.ok) return { ...bot, view: result.value, error: null };
        // No stored state (404): no rules to show for it.
        return result.status === 404 ? null : { ...bot, view: null, error: result.error };
      }),
    ).then((rows) => {
      if (live) setRead({ key, rows: rows.filter((row): row is BotRules => row !== null) });
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [control, key, tick]);
  const refresh = useCallback(() => setTick((value) => value + 1), []);
  // A rule made, used, revoked or suspended in this tab (a chat, a Bot's Rules section): read again.
  useEffect(() => onRulesChanged((slug) => bots.some((bot) => bot.slug === slug) && refresh()), [bots, refresh]);
  return { list: read !== null && read.key === key ? read.rows : null, refresh };
}

export function RulesSettings() {
  const control = useMemo(() => launcherControlClient(), []);
  const directory = useBotDirectory();
  const bots = useMemo(
    () => directory.records.filter((record) => record.state !== null).map((record) => ({ slug: record.slug, name: typeof record.spec?.name === "string" && record.spec.name.trim() !== "" ? record.spec.name : record.slug })),
    [directory.records],
  );
  const { list: read } = useAllBotRules(control, bots);
  // While the Bots themselves load there is nothing to say yet: "Reading rules…", never "No saved
  // rules" (QA v0.2 H3: 6 s of it once).
  const list = directory.status === "loading" ? null : read;
  const [nowMs] = useState(() => Date.now());
  if (control === null) return null;
  const rows = (list ?? []).flatMap((bot) => (bot.view?.rules ?? []).map((rule) => ({ bot, rule })));
  const problems = (list ?? []).filter((bot) => bot.error !== null || bot.view?.status === "broken");
  const act = (slug: string, action: (control: ControlClient) => Promise<{ readonly ok: boolean; readonly error?: string }>) => async () => {
    const result = await action(control);
    // This list (it listens too) and the Bot's own Rules section, if it is on screen.
    notifyRulesChanged(slug);
    return result.ok ? null : (result.error ?? "failed");
  };
  return (
    <Section description={'Every "Always allow" your Bots have: each answers exactly what it shows, and Revoke stops it at the next card.'} id="rules" title="Rules">
      <div className="grid gap-2 px-3 py-2.5" data-testid="settings-rules-list">
        {problems.map((bot) => (
          <p className="text-xs text-error-foreground" data-testid="settings-rules-problem" key={bot.slug}>
            {bot.name}: {bot.error !== null ? `couldn't read its rules (${bot.error})` : `its rules answer nothing until this is fixed: ${bot.view?.problem}`}
          </p>
        ))}
        {list === null ? (
          <p className="text-[13px] text-faint" data-testid="settings-rules-reading">
            Reading rules…
          </p>
        ) : rows.length === 0 ? (
          <p className="text-[13px] text-muted-foreground max-md:text-[15px]" data-testid="settings-rules-empty">
            No saved rules. "Always allow" on a Bot's card saves one, for exactly what the card showed.
          </p>
        ) : (
          <RowList label="Saved rules of every Bot">
            {rows.map(({ bot, rule }) => (
              <RuleRow
                bot={bot.name}
                botSlug={bot.slug}
                key={`${bot.slug}:${rule.id}`}
                nowMs={nowMs}
                onResume={act(bot.slug, (client) => client.rules.resume(bot.slug, rule.id))}
                onRevoke={act(bot.slug, (client) => client.rules.revoke(bot.slug, rule.id))}
                rule={rule}
              />
            ))}
          </RowList>
        )}
      </div>
    </Section>
  );
}
