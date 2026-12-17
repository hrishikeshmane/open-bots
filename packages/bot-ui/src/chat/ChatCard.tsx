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
 * 14px radius, surface fill, its edge the theme's `surface-edge` (none in dark; an error card keeps
 * its red line); on phones 16px radius, 15px body, 42px full-width
 * buttons.
 */
export function ChatCard({ className, tone = "default", ...props }: ComponentProps<"section"> & { readonly tone?: "default" | "error" }) {
  const docked = use(DockedCard);
  return (
    <section
      {...props}
      className={cn(
        docked ? "-mx-2 -mt-1.5" : "rounded-[14px] bg-surface shadow-card max-md:rounded-2xl",
        docked ? null : tone === "error" ? "border border-destructive/30" : "surface-edge",
        className,
      )}
      data-docked={docked || undefined}
    />
  );
}

/**
 * Header row: a 28px icon box, title and subtitle, optional trailing element (app chip). The chip
 * shows on a phone too: it is where a card names its app, and the title and subtitle don't.
 */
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
        <h3 className="text-13.5 leading-[1.3] font-semibold text-strong" dir="auto" id={props.titleId}>
          {props.title}
        </h3>
        {props.subtitle ? (
          <p className="text-xs text-muted-foreground max-md:text-13" dir="auto">
            {props.subtitle}
          </p>
        ) : null}
      </div>
      {props.end ? (
        <div className="ms-auto shrink-0" data-slot="chat-card-end">
          {props.end}
        </div>
      ) : null}
    </div>
  );
}

export function ChatCardBody({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={cn("px-3.5 pt-2.5 text-13.5 leading-[1.6] text-foreground max-md:text-15", className)} />;
}

/** "To **Lilet Park** · Re: Q4 renewal" (mockup `.card-b .meta`). */
export function ChatCardMeta({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={cn("mb-1.5 text-12.5 text-muted-foreground max-md:text-13.5 [&_b]:font-medium [&_b]:text-foreground", className)} />;
}

/**
 * The decision row (FLOW-WALK A9): one look on every card. The buttons sit at the end, the primary
 * last; `note` (a quiet line) and any text links take the start. `stack` = the approval layout: on
 * phones the primary takes the full row, first, and the rest share the next one (mockup `.card-f.stack`).
 */
export function ChatCardFooter({ className, stack = false, note, children, ...props }: ComponentProps<"div"> & { readonly stack?: boolean | undefined; readonly note?: ReactNode }) {
  // Docked, a tall card scrolls inside the dock: its actions stay pinned in view (review r1 MUST 3),
  // on the banner's own tinted surface.
  const docked = use(DockedCard);
  return (
    <div
      {...props}
      className={cn(
        "flex flex-wrap items-center justify-end gap-2 px-3.5 py-3",
        // A phone stacks the primary on top; a line of words in the row (a handoff's "keeps its own
        // permissions") reads above it, never between the primary and the rest.
        stack && "max-md:[&>[data-tone=primary]]:order-first max-md:[&>[data-tone=primary]]:basis-full max-md:[&>p]:order-first",
        docked && "sticky bottom-0 z-10 [background:linear-gradient(var(--chat-composer-attached-tint,transparent),var(--chat-composer-attached-tint,transparent)),var(--surface)]",
        className,
      )}
      data-stack={stack || undefined}
    >
      {note ? <div className="me-auto text-xs text-muted-foreground max-md:hidden">{note}</div> : null}
      {children}
    </div>
  );
}

/**
 * A card action: Grok's 32px pill (grok-visual-gap "Primary action"), 13.5px medium, as Settings'
 * row pills. `primary` is the white pill, `secondary` the `bg-control` pill with no border, `ghost`
 * text only until hovered (a pill on phones). Phones: 44px targets sharing the row. A label longer than the row wraps
 * inside the button (names are the owner's: QA v0.2 H2 saw "Always allow A → B" run past a phone's
 * edge), so the heights are floors. The `sm:` sizes repeat the plain ones (Button's `sm` size sets `sm:h-7`).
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
        "rounded-full px-3.5 text-13.5 font-medium shadow-none before:rounded-full disabled:opacity-40 sm:text-13.5",
        icon ? "size-8 sm:size-8" : "h-auto min-h-8 max-w-full whitespace-normal py-1 text-center [overflow-wrap:anywhere] sm:h-auto sm:min-h-8",
        "max-md:flex-1 max-md:text-15",
        icon ? "touch:size-11" : "touch:min-h-11 max-md:py-2",
        icon && "px-0 text-muted-foreground max-md:flex-none",
        tone === "secondary" && "bg-control",
        // A phone has no hover: there a ghost action is a pill like the rest.
        tone === "ghost" && "text-muted-foreground max-md:bg-control max-md:text-foreground",
        className,
      )}
      data-tone={tone}
      size={icon ? "icon-sm" : "sm"}
      variant={tone === "primary" ? "default" : "ghost"}
    />
  );
}
