/**
 * A Bot task over the page that opened it (Export, Import): New Bot's frame (NewBotPage
 * `NewBotModal`, Settings' modal in one 704px column) with the task's title, a quiet crumb and the
 * round close; a phone's full screen with a 64px header. Its page scrolls like a Settings page
 * (`data-settings-scroll`, ../settings/settings.css: pill buttons, Grok's cards). The route says it
 * is a modal (`staticData.modal`, app/shell/appModal), so Esc, the X and the backdrop close it there.
 * Both tasks are the computer's: a phone's token sees the line saying so, inside the frame.
 */
import { LOCAL_ONLY_MESSAGE } from "@open-bots/bot-kit/control";
import { AppRouteModal, AppRouteModalClose } from "@open-bots/bot-ui/components/AppRouteModal";
import { CLOSE_BUTTON_CLASS } from "@open-bots/bot-ui/components/dialog";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { closeAppModal, modalMayClose } from "../../app/shell/appModal";
import { useShell } from "../../app/shell/ShellContext";
import { useIsPhoneCredential } from "../../connection/control";

export function TaskModal(props: { readonly title: string; readonly crumb?: ReactNode; readonly actions?: ReactNode; readonly testId: string; readonly children: ReactNode }) {
  const router = useRouter();
  const phone = useShell().mode === "phone";
  const phoneCredential = useIsPhoneCredential();
  const actions = phoneCredential ? null : props.actions;
  return (
    <AppRouteModal
      className="bg-canvas md:h-[min(665px,88vh)] md:max-h-none md:w-[min(704px,92vw)] md:max-w-none md:rounded-[22px] md:border-border-soft"
      label={props.title}
      onBeforeClose={modalMayClose}
      onClose={() => closeAppModal(router)}
    >
      {phone ? (
        <header className="flex h-16 shrink-0 items-center gap-2.5 px-4" data-slot="page-header">
          <h1 className="min-w-0 flex-1 truncate text-[17px] font-medium text-strong">{props.title}</h1>
          {actions}
          <AppRouteModalClose className="size-11! rounded-full bg-surface" />
        </header>
      ) : (
        <header className="flex shrink-0 items-center gap-1.5 ps-8 pe-3 pt-3" data-slot="page-header">
          <h1 className="flex min-w-0 flex-1 items-baseline pt-4 pb-1 text-[19px] font-medium tracking-[-0.01em] text-strong" data-slot="page-title">
            <span className="shrink-0">{props.title}</span>
            {props.crumb ? (
              <span className="ms-2.5 min-w-0 truncate text-[15px] font-normal tracking-normal text-muted-foreground" data-testid={`${props.testId}-crumb`}>
                {props.crumb}
              </span>
            ) : null}
          </h1>
          {actions}
          <AppRouteModalClose className={cn("self-start", CLOSE_BUTTON_CLASS)} />
        </header>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-settings-scroll="">
        <div className="min-w-0 px-8 pt-5 pb-10 max-md:px-4 max-md:pt-1" data-testid={props.testId}>
          {phoneCredential ? <EmptyState data-testid="local-only-page" line={`${LOCAL_ONLY_MESSAGE} A phone can chat with your Bots and answer them, not change what they can do.`} /> : props.children}
        </div>
      </div>
    </AppRouteModal>
  );
}
