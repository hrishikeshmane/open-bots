/**
 * An app to connect, in a Bot's chat (Grok's Gmail / Outlook cards; OpenBot's first run): bot-ui's
 * AppConnectCard with the catalog's logo, Connect or Manage, a chip per account, "+ Add another
 * account" where the app takes more than one, and the caption in the Bot's permission level's words.
 */
import { appName } from "@open-bots/bot-kit/bots";
import type { AppCard } from "@open-bots/bot-kit/connectors";
import { levelOf, type PermissionLevel } from "@open-bots/bot-kit/permissions";
import { AppConnectCard, type AppConnectAccount } from "@open-bots/bot-ui/chat/AppRequestCard";
import { useEffect, useState } from "react";

import { launcherControlClient } from "../../connection/control";
import { useExecutor } from "../../lib/connectors";
import { connectCard } from "./AppCard";
import { openConnectApps } from "./dialogStore";
import { AppMark } from "./parts";

/** What the Bot does with an app at each permission level (bot-kit PERMISSION_LEVEL_COPY's rules). */
const ASKS: Readonly<Record<PermissionLevel, string>> = {
  ask: "asks before making changes",
  important: "asks before sending or deleting anything",
  everything: "acts without asking, except payments",
};

export const appsCaption = (bot: string, level: PermissionLevel) => `${bot} ${ASKS[level]}. Disconnect at any time.`;

let levels: { readonly at: number; readonly read: Promise<((slug: string) => PermissionLevel) | null> } | null = null;

/** The Bot's permission level, or null until it is read (or when it can't be: then no caption). */
function useBotLevel(slug: string | null): PermissionLevel | null {
  const [level, setLevel] = useState<PermissionLevel | null>(null);
  useEffect(() => {
    const control = launcherControlClient();
    if (slug === null || control === null) return;
    if (levels === null || Date.now() - levels.at > 30_000) {
      const read = control.permissions.get().then((result) => {
        if (result.ok) return (bot: string) => levelOf(result.value, bot);
        // A failed read is tried again by the next card, not kept.
        if (levels?.read === read) levels = null;
        return null;
      });
      levels = { at: Date.now(), read };
    }
    let live = true;
    void levels.read.then((of) => {
      if (live) setLevel(of === null ? null : of(slug));
    });
    return () => {
      live = false;
    };
  }, [slug]);
  return level;
}

const accountsOf = (card: AppCard | null): ReadonlyArray<AppConnectAccount> =>
  (card?.app?.accounts ?? []).map((account) => ({ id: account.id, label: account.label, needsSignIn: account.signIn === "reconnect" || account.health === "credentials_rejected" || account.health === "forbidden" }));

export function ChatAppCard(props: {
  /** The app's slug (first run's `gmail`, `google-calendar`). */
  readonly slug: string;
  readonly card: AppCard | null;
  readonly bot: { readonly slug: string; readonly name: string } | null;
  readonly connected: boolean;
  /** Connect: the Connect apps dialog on this app, its sign-in started during the click. */
  readonly onConnect: (() => void) | null;
  /** This computer can't run apps: the line instead of the app's, and no button. */
  readonly elsewhere: string | null;
  /** The last card of a group carries the caption. */
  readonly caption: boolean;
  readonly name?: string;
}) {
  const { card, connected } = props;
  const name = props.name ?? card?.name ?? appName(props.slug);
  const botName = props.bot?.name ?? "Your Bot";
  const level = useBotLevel(props.bot?.slug ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Connected while on screen: the accounts row pops in (one connected before the card showed just shows).
  const [before] = useState(connected);
  const executor = useExecutor();
  const status = "value" in executor ? executor.value : null;
  const accounts = accountsOf(card);
  const many = card?.app?.requirements[0]?.cardinality !== "one";
  const manage = () => openConnectApps(card === null ? { kind: "grid" } : { kind: "detail", key: card.key });
  const addAccount = async () => {
    if (card === null) return;
    manage();
    setBusy(true);
    setError(null);
    const problem = await connectCard(card, status);
    setBusy(false);
    if (problem) setError(problem);
  };
  const subtitle = props.elsewhere ?? (connected ? (accounts.length === 0 ? "Connected" : `Connected · ${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}`) : `Let ${botName} use ${name}`);
  return (
    <AppConnectCard
      accounts={accounts}
      action={
        props.elsewhere !== null
          ? null
          : connected
            ? { label: "Manage", onClick: manage, tone: "secondary", testId: "first-run-app-manage" }
            : { label: "Connect", onClick: () => props.onConnect?.(), tone: "primary", disabled: props.onConnect === null, testId: "first-run-connect" }
      }
      addAccount={connected && many && card?.app != null && accounts.length > 0 ? { label: "Add another account", onClick: () => void addAccount(), busy, testId: "first-run-add-account" } : null}
      caption={props.caption && props.elsewhere === null && level !== null ? appsCaption(botName, level) : null}
      connected={connected}
      error={error}
      landed={connected && !before}
      mark={<AppMark className="rounded-[12px]" icons={card?.icons} size={44} slug={props.slug} />}
      name={name}
      slug={props.slug}
      subtitle={subtitle}
      {...(props.elsewhere !== null ? { subtitleTestId: "first-run-apps-elsewhere" } : {})}
      testId="first-run-app"
      verified={card !== null && (card.entry !== null || card.preset !== null)}
    />
  );
}
