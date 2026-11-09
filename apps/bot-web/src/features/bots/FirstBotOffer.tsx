/**
 * One path to a first Bot (v0.7 §0, Grok's): OpenBot. Where an install has no Bots (Home, the phone
 * roster, setup's First Bot step) this offers "Start with OpenBot" and nothing that competes with it;
 * the templates live under New Bot ("Browse templates"), each with a preview before it is made.
 * Phones can't create a Bot: they say where to.
 */
import { BOT_TEMPLATES, OPENBOT_TEMPLATE } from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { BotAvatar } from "./Avatar";
import { useOpenBotStart } from "./OpenBotStarter";

export function FirstBotOffer(props: { readonly className?: string; readonly onCreated?: (slug: string) => void }) {
  const phone = useIsPhoneCredential();
  const navigate = useNavigate();
  const openBot = useOpenBotStart();
  const [busy, setBusy] = useState(false);
  if (phone) {
    return (
      <p className={cn("px-1 text-sm text-muted-foreground", props.className)} data-testid="first-bot-phone">
        Create a Bot on your computer; it shows up here.
      </p>
    );
  }
  const start = async () => {
    setBusy(true);
    const slug = await openBot.startNow();
    setBusy(false);
    if (slug === null) return;
    props.onCreated?.(slug);
    void navigate({ to: "/bots/$slug", params: { slug } });
  };
  return (
    <div className={cn("grid gap-3", props.className)} data-testid="first-bot-offer">
      <div className="flex items-center gap-3">
        <BotAvatar color={OPENBOT_TEMPLATE.avatar.color} shape={OPENBOT_TEMPLATE.avatar.shape} size={40} />
        <div className="min-w-0">
          <p className="text-sm font-medium text-strong">{OPENBOT_TEMPLATE.name}</p>
          <p className="text-[13px] text-muted-foreground">{OPENBOT_TEMPLATE.tagline}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button className="max-md:h-11" data-testid="first-bot-start" disabled={busy || !openBot.canStart} onClick={() => void start()}>
          {busy ? <Spinner className="size-4" /> : null}
          {busy ? "Setting up OpenBot…" : "Start with OpenBot"}
        </Button>
        <Button className="max-md:h-11" data-testid="first-bot-templates" render={<Link to="/bots/new" />} variant="ghost">
          Browse {BOT_TEMPLATES.length} templates
        </Button>
      </div>
    </div>
  );
}
