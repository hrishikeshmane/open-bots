/**
 * What a phone may not change (docs/hld/phone-loop.md §7.6): Connect apps, grants, Set up,
 * creating, importing, duplicating, editing or deleting a Bot, the Bots runtime, the push server
 * and Devices. A phone's device token can't (the launcher answers 403 `local_only`), so the app
 * says where it can be done instead of offering a control that fails.
 */
import { LOCAL_ONLY_MESSAGE } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useIsPhoneCredential } from "../../connection/control";
import { PHONE_TAP } from "./ui";

/** One muted line: "Change this on your computer." */
export function LocalOnlyNote(props: { readonly className?: string }) {
  return (
    <p className={`text-[12.5px] text-muted-foreground max-md:text-[14px] ${props.className ?? ""}`} data-testid="local-only">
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
        <EmptyState
          action={
            <Button className={`rounded-full px-4 ${PHONE_TAP}`} render={<Link to="/" />} size="sm">
              Back to your Bots
            </Button>
          }
          data-testid="local-only-page"
          // The header already names the page: the line says the rest.
          line={`${LOCAL_ONLY_MESSAGE} A phone can chat with your Bots and answer them, not change what they can do.`}
        />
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
