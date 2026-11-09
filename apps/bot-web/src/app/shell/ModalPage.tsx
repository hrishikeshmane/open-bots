import { AppRouteModal, AppRouteModalClose } from "@open-bots/bot-ui/components/AppRouteModal";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem, WorkspaceBreadcrumbSeparator, WorkspaceBreadcrumbText } from "@open-bots/bot-ui/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "@open-bots/bot-ui/components/WorkspacePageContainer";
import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { closeAppModal, modalMayClose } from "./appModal";
import { useShell } from "./ShellContext";

/**
 * A route modal's frame (T3's settings modal, `_chat.settings.tsx`), for a Bot's settings (Settings
 * has its own, Grok's: features/settings/SettingsNav): bot-ui's AppRouteModal around
 *   desktop and tablet  the sections' nav in the left column (w-60, the sidebar's colours), a
 *                       header with the crumb ("Settings › General") and the close button
 *   phone               full screen: the modal's name and a 44px round close (no Back: closing is
 *                       the way out), the sections as chips above the page
 * and the page in T3's readable container below, scrolling, sections 32px apart. The route's
 * component renders it (its route has `staticData.modal`, ./appModal); closing lands on the page
 * that opened it.
 */
export function ModalPage(props: {
  /** The modal's name: its accessible label, the crumb's first part, the phone header. */
  readonly label: string;
  /** The current section ("General"): the crumb's second part. */
  readonly section: string;
  /** The left column's links (desktop and tablet). */
  readonly nav: ReactNode;
  /** The same links as chips (phones). */
  readonly chips: ReactNode;
  /** The page container's class and data attributes (test ids). */
  readonly container?: { readonly className?: string; readonly [data: `data-${string}`]: string | undefined };
  readonly children: ReactNode;
}) {
  const router = useRouter();
  const phone = useShell().mode === "phone";
  const { className, ...container } = props.container ?? {};
  return (
    <AppRouteModal label={props.label} onBeforeClose={modalMayClose} onClose={() => closeAppModal(router)}>
      <div className="relative flex min-h-0 flex-1">
        {phone ? null : (
          <nav aria-label={`${props.label} sections`} className="flex w-60 shrink-0 flex-col overflow-y-auto border-e border-border-soft bg-sidebar p-2 text-sidebar-foreground surface-grain">
            {props.nav}
          </nav>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {phone ? (
            <header className="flex h-16 shrink-0 items-center gap-2.5 px-4" data-slot="page-header">
              <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-strong">{props.label}</h1>
              <AppRouteModalClose className="size-11! rounded-full bg-surface shadow-float" />
            </header>
          ) : (
            <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border-soft ps-5 pe-2" data-slot="page-header">
              <WorkspaceBreadcrumb ariaLabel={`${props.label} breadcrumb`} className="flex-1">
                <WorkspaceBreadcrumbItem>
                  <WorkspaceBreadcrumbText>{props.label}</WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbItem>
                <WorkspaceBreadcrumbSeparator />
                <WorkspaceBreadcrumbItem className="truncate" current>
                  <h1 className="min-w-0 text-sm font-medium text-strong">
                    <WorkspaceBreadcrumbText>{props.section}</WorkspaceBreadcrumbText>
                  </h1>
                </WorkspaceBreadcrumbItem>
              </WorkspaceBreadcrumb>
              <AppRouteModalClose />
            </header>
          )}
          <div className="topbar-scroll-fade min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <WorkspacePageContainer className={className ? `gap-8 ${className}` : "gap-8"} {...container}>
              {phone ? props.chips : null}
              {props.children}
            </WorkspacePageContainer>
          </div>
        </div>
      </div>
    </AppRouteModal>
  );
}
