/**
 * A failed reply's card with the one thing to tap (bot-kit providerErrors `failureAction`, chat-feel
 * item 3): Sign in (the chat's provider's row in Settings › Models and usage, where its sign-in is), the model
 * switch (`ModelUnavailableCard`), See usage (the plan's usage, which says when it resets), or Try
 * again (also after a connection that dropped). After signing in, Try again stays one quiet tap
 * away: the sentence says "then try again". Nothing to press when no action helps. A settled card
 * (bot-kit `liveFailureKey`: not the newest failure, or you wrote or a later run answered since) is
 * history: it keeps its words and drops Try again and Sign in.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { ErrorCard } from "@open-bots/bot-ui/chat/Cards";
import { ChatCardButton } from "@open-bots/bot-ui/chat/ChatCard";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Link } from "@tanstack/react-router";
import { RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { settingsLink } from "../settings/sections";
import { ModelUnavailableCard, type ModelSwitchAction } from "./ModelSwitch";

type ErrorRow = Extract<BotFeedRow, { kind: "error" }>;

export function FailureCard(props: {
  readonly row: ErrorRow;
  readonly modelSwitch: ModelSwitchAction | null | undefined;
  readonly onRetry: () => void | Promise<void>;
  /** Tried again or moved on since (a later failure, message or answered run): no Try again, no Sign in. */
  readonly settled?: boolean | undefined;
  /** The Settings row of the provider this chat runs on, where Sign in lands (its row opens, Sign in again focused); else the providers. */
  readonly signInRow?: "claude" | "codex" | undefined;
}) {
  const [trying, setTrying] = useState(false);
  const tryAgain = async () => {
    setTrying(true);
    try {
      await props.onRetry();
    } finally {
      setTrying(false);
    }
  };
  const row = props.settled && props.row.canRetry ? { ...props.row, canRetry: false } : props.row;
  if (row.action === "switch-model") return <ModelUnavailableCard action={props.modelSwitch} onRetry={() => void tryAgain()} row={row} trying={trying} />;
  const retry = (tone: "primary" | "ghost") =>
    row.canRetry ? (
      <ChatCardButton busy={trying} data-testid="error-retry" onClick={() => void tryAgain()} tone={tone}>
        {trying ? <Spinner className="size-3.5" /> : <RotateCcwIcon className="size-3.5" />}
        Try again
      </ChatCardButton>
    ) : null;
  const actions = (() => {
    switch (row.action) {
      case "sign-in":
        if (props.settled) return null;
        return (
          <>
            {retry("ghost")}
            <ChatCardButton data-testid="error-sign-in" render={<Link {...settingsLink(props.signInRow ?? "providers")} />} tone="primary">
              Sign in
            </ChatCardButton>
          </>
        );
      case "see-usage":
        return (
          <ChatCardButton data-testid="error-see-usage" render={<Link hash="plan-usage" to="/settings" />} tone="primary">
            See usage
          </ChatCardButton>
        );
      case "retry":
      case "check-connection":
        return retry("primary");
      default:
        return null;
    }
  })();
  return <ErrorCard actions={actions} row={row} />;
}
