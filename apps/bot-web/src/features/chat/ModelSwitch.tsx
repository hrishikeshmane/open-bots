/**
 * A run that failed because its model isn't available on this account (bot-kit chat
 * `modelUnavailable`: Bedrock's "The provided model identifier is invalid", fresh-install QA FI-02):
 * the error card says so in plain words, with the raw error folded under it, and offers one click
 * to another model (prefs `switchTargetModel`: one that has run here first), or the Bot's edit
 * page to pick another. Retrying the same model is never offered; once the chat runs on another
 * one, Try again is.
 *
 * On Codex the chat itself can't move: before a turn Codex compacts the conversation on the chat's
 * previous model, the refused one, so every later turn fails the same way (fix-codex-modelnotfound
 * round 2). There the card offers "Start fresh on <model>" (`onStartFresh`): the Bot moves to it and a
 * new chat opens with the failed message in its composer, unsent. Try again is never offered there.
 *
 * `ModelBlockedCard` is the same switch before a turn (QA-2 B3): on a host whose models are
 * restricted (the launcher's `models`, as on Bedrock) a model outside them never fails, Claude
 * quietly runs its own default (Opus) instead, so the chat sends nothing on it and says so calmly.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { ErrorCard } from "@open-bots/bot-ui/chat/Cards";
import { ChatCardButton } from "@open-bots/bot-ui/chat/ChatCard";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Link } from "@tanstack/react-router";
import { RotateCcwIcon, SparklesIcon } from "lucide-react";

import { PHONE_TAP } from "../connection/ui";
import { useState } from "react";

type ErrorRow = Extract<BotFeedRow, { kind: "error" }>;

export interface ModelSwitchAction {
  /** The model the chat runs on now (its slug). */
  readonly current: string;
  /** A model's display name. */
  readonly nameOf: (slug: string) => string;
  /** What one click switches to (`switchTargetModel`), or null when nothing else is offered here. */
  readonly target: { readonly slug: string; readonly name: string; readonly proven: boolean } | null;
  /** Moves the Bot (everywhere it runs) or the thread to `slug`; resolves to an error, or null. */
  readonly onSwitch: (slug: string) => Promise<string | null>;
  /**
   * A Bot's model as its BotState says (written last by a move, after the home thread and every
   * routine), or null in a plain thread: until it changes, the Bot still runs the failed model
   * somewhere (its routines), whatever the thread runs now.
   */
  readonly botModel: string | null;
  /** The Bot's slug, for its edit page (Pick another), or null in a plain thread. */
  readonly botSlug: string | null;
  /** Who couldn't reply: the Bot's name (null: "It"). */
  readonly botName?: string | null;
  /**
   * A Codex Bot: a new chat on `slug` with the failed message in its composer (this chat can't
   * change models); resolves to an error, or null. Absent: the card switches this chat.
   */
  readonly onStartFresh?: ((slug: string) => Promise<string | null>) | null;
}

export function ModelUnavailableCard(props: { readonly row: ErrorRow; readonly action: ModelSwitchAction | null | undefined; readonly onRetry: () => void; readonly trying?: boolean }) {
  const { row, action } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [switchFailed, setSwitchFailed] = useState(false);
  const failed = row.model;
  const failedName = failed ? (action?.nameOf(failed) ?? failed) : "this model";
  const who = action?.botName ?? "It";
  // Moved on already (this card or the edit page): the thread and, for a Bot, its stored model
  // (written after the routines) are both elsewhere, and this card's last switch didn't fail.
  // A failed or partial move keeps Switch and Pick another (review follow-up).
  const switched =
    action !== null && action !== undefined && failed !== null && action.current !== failed && (action.botModel === null || action.botModel !== failed) && !switchFailed;
  const target = action?.target ?? null;
  const switchTo = async (slug: string) => {
    if (!action) return;
    setBusy(true);
    setError(null);
    const failure = await action.onSwitch(slug);
    setBusy(false);
    setSwitchFailed(failure !== null);
    if (failure !== null) setError(failure);
  };
  const startFresh = action?.onStartFresh ?? null;
  if (startFresh) {
    // Moved elsewhere already: a fresh chat on that model; else on the card's target.
    const fresh = switched ? { slug: action!.current, name: action!.nameOf(action!.current) } : target;
    const start = async (slug: string) => {
      setBusy(true);
      setError(null);
      const failure = await startFresh(slug);
      setBusy(false);
      if (failure !== null) setError(failure);
    };
    const said = switched
      ? `${who} couldn't reply on ${failedName}, and this chat can't change models: start a fresh one on ${fresh!.name}.`
      : `${who} couldn't reply on ${failedName}: your provider doesn't offer it on this account.${target?.proven ? ` ${target.name} has worked here.` : ""} This chat can't change models, so start a fresh one.`;
    return (
      <ErrorCard
        actions={
          <>
            {action?.botSlug ? (
              <ChatCardButton data-testid="model-pick" render={<Link params={{ slug: action.botSlug }} to="/bots/$slug/edit" />} tone="ghost">
                Pick another
              </ChatCardButton>
            ) : null}
            {fresh ? (
              <ChatCardButton busy={busy} data-testid="model-start-fresh" onClick={() => void start(fresh.slug)} tone="primary">
                {busy ? <Spinner className="size-3.5" /> : null}
                Start fresh on {fresh.name}
              </ChatCardButton>
            ) : null}
          </>
        }
        message={
          <>
            {said}
            {error ? (
              <span className="mt-1 block text-destructive-foreground" role="alert">
                {error}
              </span>
            ) : null}
          </>
        }
        row={row}
      />
    );
  }
  // The buttons say what to do; the sentence says what happened (and whether the offer worked here).
  const message = switched
    ? `${who} couldn't reply on ${failedName}. It's on ${action.nameOf(action.current)} now${row.canRetry ? ": try again." : "."}`
    : `${who} couldn't reply on ${failedName}: your provider doesn't offer it on this account.${
        target ? (target.proven ? ` ${target.name} has worked here.` : "") : action?.botSlug ? " Pick another model." : " Pick another model below."
      }`;
  const actions = switched ? (
    row.canRetry ? (
      <ChatCardButton busy={props.trying === true} data-testid="model-retry" onClick={props.onRetry}>
        {props.trying === true ? <Spinner className="size-3.5" /> : <RotateCcwIcon className="size-3.5" />}
        Try again
      </ChatCardButton>
    ) : null
  ) : (
    <>
      {action?.botSlug ? (
        <ChatCardButton data-testid="model-pick" render={<Link params={{ slug: action.botSlug }} to="/bots/$slug/edit" />} tone="ghost">
          Pick another
        </ChatCardButton>
      ) : null}
      {target ? (
        <ChatCardButton busy={busy} data-testid="model-switch" onClick={() => void switchTo(target.slug)} tone="primary">
          {busy ? <Spinner className="size-3.5" /> : null}
          Switch to {target.name}
        </ChatCardButton>
      ) : null}
    </>
  );
  return (
    <ErrorCard
      actions={actions}
      message={
        <>
          {message}
          {error ? (
            <span className="mt-1 block text-destructive-foreground" role="alert">
              {error}
            </span>
          ) : null}
        </>
      }
      row={row}
    />
  );
}

/**
 * Above the composer while the chat's model can't run on this computer (QA-2 B3): what is wrong
 * in one line, why nothing is sent, and the switch (prefs `switchTargetModel`, a model that ran
 * here first) or the Bot's edit page. The composer stays disabled until the chat moves.
 */
export function ModelBlockedCard(props: { readonly modelName: string; readonly botName: string; readonly action: ModelSwitchAction | null }) {
  const { action } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = action?.target ?? null;
  const switchTo = async (slug: string) => {
    if (!action) return;
    setBusy(true);
    setError(null);
    const failure = await action.onSwitch(slug);
    setBusy(false);
    if (failure !== null) setError(failure);
  };
  const next = target ? (target.proven ? ` ${target.name} has worked here.` : "") : action?.botSlug ? "" : " Pick another model below.";
  return (
    <div
      // It rises in like the status slot's other lines (the queue, the edit chip), only once the chat
      // has rendered: a chat that opens on it just shows it.
      className="mx-auto flex w-full items-start gap-3 rounded-2xl surface-edge bg-surface px-3.5 py-3 text-13 shadow-float max-md:flex-col max-md:text-15 in-data-[chat-ready]:enter-rise"
      data-model={action?.current ?? undefined}
      data-testid="model-blocked"
      role="status"
    >
      <SparklesIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground max-md:hidden" />
      <div className="min-w-0 flex-1">
        <p className="font-medium break-words text-strong" data-testid="model-blocked-title">
          {props.modelName} isn't available on this computer
        </p>
        <p className="text-muted-foreground">
          Claude would quietly use another model instead, so nothing is sent until {props.botName} is on one that works here.{next}
        </p>
        {error ? (
          <p className="mt-1 text-destructive-foreground" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      {target || action?.botSlug ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {target ? (
            <Button className={PHONE_TAP} busy={busy} data-testid="model-blocked-switch" onClick={() => void switchTo(target.slug)} size="sm">
              {busy ? <Spinner className="size-4" /> : null}
              Switch to {target.name}
            </Button>
          ) : null}
          {action?.botSlug ? (
            <Button className={PHONE_TAP} data-testid="model-blocked-pick" render={<Link params={{ slug: action.botSlug }} to="/bots/$slug/edit" />} size="sm" variant="ghost">
              Pick another
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
