/**
 * The messages that came in from Slack or Telegram while the session was off (`GET /v1/channels/<surface>/held`),
 * read before any of them runs (sec2 #2: a message sent from a lost phone must not run unseen when
 * the owner presses Continue at their desk). The continue page and Settings' Continue dialog list
 * them the same way, with the same two choices: Send it (them), Discard.
 */
import type { ChannelHeld, ChannelHeldChoice, ChannelSurface } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";

import { fileTypeWord, heldIntro, heldReason, heldSendLabel, heldTime } from "./copy";

/** The list and its intro. `surface`: "this DM" or "this chat" when they wait for a Bot. The intro counts what is listed, as HeldChoices' button does. */
export function HeldList(props: { readonly messages: ChannelHeld["messages"]; readonly surface: ChannelSurface; readonly className?: string }) {
  return (
    <div className={cn("grid w-full gap-2 text-start", props.className)} data-testid="channels-held">
      <p className="text-[13px] text-muted-foreground max-md:text-[15px]">{(() => {
          const reason = heldReason(props.messages);
          return heldIntro(props.messages.length, reason.why, props.surface, reason);
        })()}</p>
      <ul className="grid max-h-64 gap-1.5 overflow-y-auto">
        {props.messages.map((message) => {
          const time = heldTime(message.at);
          return (
            <li className="grid gap-0.5 rounded-xl bg-user-bubble px-3 py-2" data-testid="channels-held-message" key={message.key}>
              <span className="line-clamp-4 text-sm break-words whitespace-pre-wrap text-strong max-md:text-[15px]" dir="auto">
                {message.text}
              </span>
              {(message.files ?? []).map((file, index) => (
                // Two files may share a name: keyed by the message's key and the file's place in it.
                <span className="truncate text-[12px] text-muted-foreground max-md:text-[13px]" data-testid="channels-held-file" data-type={file.type ?? undefined} key={`${message.key}:${index}`}>
                  {`${fileTypeWord(file.type)} · ${file.name}`}
                </span>
              ))}
              {/* Muted, not faint: faint is under 4.5:1 on the light bubble (theme.contrast.test.ts). */}
              {time ? <span className="text-[11.5px] text-muted-foreground tabular-nums max-md:text-[12.5px]">{time}</span> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Send it (them) / Discard (or one Continue when nothing waits). `busy`: the choice in flight. */
export function HeldChoices(props: { readonly count: number; readonly busy: ChannelHeldChoice | "continue" | null; readonly onChoose: (choice: ChannelHeldChoice | null) => void; readonly className?: string; readonly tall?: boolean }) {
  const size = props.tall ? "h-12 w-full touch-manipulation text-[16px]" : "max-md:min-h-11";
  if (props.count === 0) {
    return (
      <Button className={cn(size, props.className)} data-testid="channels-continue-button" disabled={props.busy !== null} onClick={() => props.onChoose(null)}>
        {props.busy !== null ? <Spinner className="size-4" /> : null}
        Continue
      </Button>
    );
  }
  return (
    // The primary first on a phone (ConsentSheet's order), on the right on a desktop.
    <div className={cn("flex w-full flex-col-reverse gap-2", !props.tall && "sm:w-auto sm:flex-row sm:justify-end", props.className)}>
      <Button className={size} data-testid="channels-held-discard" disabled={props.busy !== null} onClick={() => props.onChoose("discard")} variant="outline">
        {props.busy === "discard" ? <Spinner className="size-4" /> : null}
        Discard
      </Button>
      <Button className={size} data-testid="channels-held-send" disabled={props.busy !== null} onClick={() => props.onChoose("send")}>
        {props.busy === "send" ? <Spinner className="size-4" /> : null}
        {heldSendLabel(props.count)}
      </Button>
    </div>
  );
}
