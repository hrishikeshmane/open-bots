/**
 * One path to a first Bot (v0.7 §0, Grok's): OpenBot. Where an install has no Bots (Home, the phone
 * roster, setup's First Bot step) this offers "Start with OpenBot" and nothing that competes with it;
 * the templates live under New Bot ("Browse templates"), each with a preview before it is made.
 * Phones can't create a Bot: they say where to.
 */
import { BOT_TEMPLATES, OPENBOT_TEMPLATE } from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { BotAvatar } from "./Avatar";
import { useOpenBotStart } from "./OpenBotStarter";

/** "Start with OpenBot" as a pill: makes OpenBot (a second tap waits on the same one) and opens its chat. */
export function FirstBotStart(props: { readonly className?: string; readonly onCreated?: (slug: string) => void }) {
  const navigate = useNavigate();
  const openBot = useOpenBotStart();
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    const slug = await openBot.startNow();
    setBusy(false);
    if (slug === null) return;
    props.onCreated?.(slug);
    void navigate({ to: "/bots/$slug", params: { slug } });
  };
  return (
    <Button className={cn("rounded-full px-4 max-md:h-11", props.className)} data-testid="first-bot-start" disabled={busy || !openBot.canStart} onClick={() => void start()}>
      {busy ? <Spinner className="size-4" /> : null}
      {busy ? "Setting up OpenBot…" : "Start with OpenBot"}
    </Button>
  );
}

/** Home with no Bots: the one calm page, one pill; the templates are a link in its line. */
export function NoBotsPage(props: { readonly "data-testid"?: string }) {
  const phone = useIsPhoneCredential();
  return (
    <EmptyState
      action={phone ? undefined : <FirstBotStart />}
      data-empty="no-bots"
      data-testid={props["data-testid"]}
      line={
        phone ? (
          "Create a Bot on your computer and it shows up here."
        ) : (
          <>
            Start with OpenBot, your assistant. Make more from{" "}
            <Link className="text-foreground underline underline-offset-4 hover:text-strong" data-testid="first-bot-templates" to="/bots/new">
              templates
            </Link>{" "}
            any time.
          </>
        )
      }
      title="No Bots yet"
    />
  );
}

/** OpenBot as a row (its face, name and line) with Start and the templates: setup's last step and the phone roster. */
export function FirstBotOffer(props: { readonly className?: string; readonly onCreated?: (slug: string) => void }) {
  const phone = useIsPhoneCredential();
  if (phone) {
    return (
      <p className={cn("px-1 text-sm text-muted-foreground", props.className)} data-testid="first-bot-phone">
        Create a Bot on your computer and it shows up here.
      </p>
    );
  }
  return (
    <div className={cn("grid gap-4", props.className)} data-testid="first-bot-offer">
      <div className="flex items-center gap-3">
        <BotAvatar color={OPENBOT_TEMPLATE.avatar.color} shape={OPENBOT_TEMPLATE.avatar.shape} size={40} />
        <div className="min-w-0">
          <p className="text-[15px] font-medium text-strong">{OPENBOT_TEMPLATE.name}</p>
          <p className="text-[13.5px] text-muted-foreground">{OPENBOT_TEMPLATE.tagline}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <FirstBotStart {...(props.onCreated ? { onCreated: props.onCreated } : {})} />
        <Button className="rounded-full max-md:h-11" data-testid="first-bot-templates" render={<Link to="/bots/new" />} variant="ghost">
          Browse {BOT_TEMPLATES.length} templates
        </Button>
      </div>
    </div>
  );
}
