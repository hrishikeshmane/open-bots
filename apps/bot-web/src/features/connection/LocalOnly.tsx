/**
 * What a phone may not change (docs/hld/phone-loop.md §7.6): Connect apps, grants, Set up,
 * creating, importing, duplicating, editing or deleting a Bot, the Bots runtime, the push server
 * and Devices. A phone's device token can't (the launcher answers 403 `local_only`), so the app
 * says where it can be done instead of offering a control that fails.
 */
import { LOCAL_ONLY_MESSAGE } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Link } from "@tanstack/react-router";
import { MonitorIcon } from "lucide-react";
import type { ReactNode } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useIsPhoneCredential } from "../../connection/control";
import { PHONE_TAP } from "./ui";

/** One muted line: "Change this on your computer." */
export function LocalOnlyNote(props: { readonly className?: string }) {
  return (
    <p className={`flex items-center gap-1.5 text-[12px] text-muted-foreground max-md:text-[13.5px] ${props.className ?? ""}`} data-testid="local-only">
      <MonitorIcon aria-hidden className="size-3.5 shrink-0" />
      {LOCAL_ONLY_MESSAGE}
    </p>
  );
}

/** A page a phone can't use: its title, the line, and the way back. */
export function LocalOnlyPage(props: { readonly title: string }) {
  return (
    <>
      <PageHeader title={props.title} />
      <PageBody narrow>
        <div className="grid justify-items-center gap-3 px-6 py-16 text-center" data-testid="local-only-page">
          <span className="grid size-12 place-items-center rounded-2xl bg-control text-muted-foreground [&_svg]:size-5">
            <MonitorIcon />
          </span>
          <p className="text-[16px] font-medium text-strong">{props.title}</p>
          <p className="max-w-xs text-[14px] text-muted-foreground">{LOCAL_ONLY_MESSAGE} A phone can chat with your Bots and answer them, not change what they can do.</p>
          <Button className={PHONE_TAP} render={<Link to="/" />} size="sm" variant="outline">
            Back to your Bots
          </Button>
        </div>
      </PageBody>
    </>
  );
}

/** Renders `children` on the computer; on a phone, `fallback` (by default the line). */
export function ComputerOnly(props: { readonly children: ReactNode; readonly fallback?: ReactNode }) {
  const phone = useIsPhoneCredential();
  if (!phone) return <>{props.children}</>;
  return <>{props.fallback === undefined ? <LocalOnlyNote /> : props.fallback}</>;
}

/** A route component a phone gets the LocalOnlyPage for instead. */
export function computerOnlyPage<P extends object>(title: string, Component: (props: P) => ReactNode) {
  return function ComputerOnlyRoute(props: P) {
    const phone = useIsPhoneCredential();
    return phone ? <LocalOnlyPage title={title} /> : <Component {...props} />;
  };
}
