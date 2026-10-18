import { createContext, use, type ComponentProps, type ReactNode } from "react";

import { Button } from "../components/button";
import { cn } from "../lib/utils";

/**
 * Inside the decisions dock (bot-web's DecisionDock, simplify-v04 change 5): the dock's banner is the
 * surface, so a card drops its own frame there.
 */
export const DockedCard = createContext(false);

/**
 * The inline card of the chat (mockup `.card`): drafts, approvals, questions, secrets, errors.
 * 14px radius, 1px border, surface fill; on phones 16px radius, 15px body, 42px full-width
 * buttons.
 */
export function ChatCard({ className, tone = "default", ...props }: ComponentProps<"section"> & { readonly tone?: "default" | "error" }) {
  const docked = use(DockedCard);
  return (
    <section
      {...props}
      className={cn(
        docked ? "-mx-2 -mt-1.5" : "rounded-[14px] border bg-surface shadow-card max-md:rounded-2xl",
        docked ? null : tone === "error" ? "border-destructive/30" : "border-border",
        className,
      )}
      data-docked={docked || undefined}
    />
  );
}

/** Header row: a 28px icon box, title and subtitle, optional trailing element (app chip). */
export function ChatCardHeader(props: {
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly subtitle?: ReactNode | undefined;
  readonly end?: ReactNode | undefined;
  readonly titleId?: string | undefined;
  readonly tone?: "default" | "error" | undefined;
}) {
  return (
    <div className="flex items-center gap-2.5 px-3.5 pt-3">
      <span
        aria-hidden="true"
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-lg [&_svg]:size-4",
          props.tone === "error" ? "bg-error-surface text-destructive-foreground" : "bg-control text-muted-foreground",
        )}
      >
        {props.icon}
      </span>
      <div className="min-w-0">
        {/* Titles can quote the Bot (a question's header): each reads in its own direction (B7). */}
        <h3 className="text-[13.5px] leading-[1.3] font-semibold text-strong" dir="auto" id={props.titleId}>
          {props.title}
        </h3>
        {props.subtitle ? (
          <p className="text-xs text-muted-foreground max-md:text-[13px]" dir="auto">
            {props.subtitle}
          </p>
        ) : null}
      </div>
      {props.end ? <div className="ms-auto shrink-0 max-md:hidden">{props.end}</div> : null}
    </div>
  );
}

export function ChatCardBody({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={cn("px-3.5 pt-2.5 text-[13.5px] leading-[1.6] text-foreground max-md:text-[15px]", className)} />;
}

/** "To **Lilet Park** · Re: Q4 renewal" (mockup `.card-b .meta`). */
export function ChatCardMeta({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={cn("mb-1.5 text-[12.5px] text-muted-foreground max-md:text-[13.5px] [&_b]:font-medium [&_b]:text-foreground", className)} />;
}

/**
 * Footer with actions. `stack` = the approval layout: on phones the primary button takes the
 * full row and the rest share the next one (mockup `.card-f.stack`).
 */
export function ChatCardFooter({ className, stack = false, end, children, ...props }: ComponentProps<"div"> & { readonly stack?: boolean | undefined; readonly end?: ReactNode }) {
  // Docked, a tall card scrolls inside the dock: its actions stay pinned in view (review r1 MUST 3),
  // on the banner's own tinted surface.
  const docked = use(DockedCard);
  return (
    <div
      {...props}
      className={cn(
        "flex flex-wrap items-center gap-2 px-3.5 py-3",
        stack && "max-md:[&>[data-tone=primary]]:basis-full",
        docked && "sticky bottom-0 z-10 [background:linear-gradient(var(--chat-composer-attached-tint,transparent),var(--chat-composer-attached-tint,transparent)),var(--surface)]",
        className,
      )}
      data-stack={stack || undefined}
    >
      {children}
      {end ? <div className="ms-auto text-xs text-muted-foreground max-md:hidden">{end}</div> : null}
    </div>
  );
}

/**
 * A card action (mockup `.btn`): 30px, 8px radius, 13px medium. Phones: 42px, 12px radius,
 * 15px, sharing the row. `primary` is the filled one, `ghost` text only (bordered on phones).
 * A label longer than the row wraps inside the button (names are the owner's: QA v0.2 H2 saw
 * "Always allow A → B" run past a phone's edge), so the heights are floors.
 */
export function ChatCardButton({
  tone = "secondary",
  icon = false,
  className,
  ...props
}: ComponentProps<typeof Button> & { readonly tone?: "primary" | "secondary" | "ghost" | undefined; readonly icon?: boolean | undefined }) {
  return (
    <Button
      {...props}
      className={cn(
        "rounded-lg px-3 text-[13px] font-medium shadow-none before:rounded-[7px] disabled:opacity-40 sm:text-[13px]",
        icon ? "h-7.5 sm:h-7.5" : "h-auto min-h-7.5 max-w-full whitespace-normal py-1 text-center [overflow-wrap:anywhere] sm:h-auto sm:min-h-7.5",
        // Phones: 44px targets (the mockup's 42px buttons, raised to the tap-target floor).
        "max-md:flex-1 max-md:rounded-xl max-md:text-[15px] max-md:before:rounded-[11px]",
        icon ? "max-md:h-11" : "max-md:min-h-11 max-md:py-2",
        icon && "w-7.5 px-0 text-muted-foreground max-md:w-11 max-md:flex-none",
        tone === "ghost" && "text-muted-foreground max-md:border-border max-md:bg-surface max-md:text-foreground",
        className,
      )}
      data-tone={tone}
      size={icon ? "icon-sm" : "sm"}
      variant={tone === "primary" ? "default" : tone === "ghost" ? "ghost" : "outline"}
    />
  );
}
