/**
 * The phone's row actions (long-press a pin or a row): a bottom sheet (drag it down or flick it
 * away) with 52px rows, no swipe actions on the rows, a "Done" pill. Same actions as the desktop
 * menu; "Move to section" opens a list in place, with a field for a new section.
 */
import { SECTION_MAX } from "@open-bots/bot-kit/domain";
import type { RosterRow } from "@open-bots/bot-kit/roster";
import { Button } from "@open-bots/bot-ui/components/button";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { Input } from "@open-bots/bot-ui/components/input";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleDotIcon,
  CircleIcon,
  EyeOffIcon,
  FolderInputIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SquareIcon,
  SquarePenIcon,
  StarIcon,
  StarOffIcon,
  TagIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { SheetDone } from "../../app/shell/Toolbar";
import { PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { hideBot, markRead, markUnread, moveToSection, setPinned, setPrimaryBot, stopBots } from "./actions";
import { botPath } from "./model";
import { RosterAvatar } from "./parts";
import { promptTag } from "./ui";
import { useIsPhoneCredential } from "../../connection/control";

function SheetRow(props: { readonly icon: ReactNode; readonly children: ReactNode; readonly onClick: () => void; readonly end?: ReactNode; readonly testId?: string }) {
  return (
    <button
      className="grid min-h-13 w-full grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 text-start text-[15.5px] text-strong active:bg-row-hover"
      data-testid={props.testId}
      onClick={props.onClick}
      type="button"
    >
      <span className="grid place-items-center text-muted-foreground [&_svg]:size-[18px]">{props.icon}</span>
      {/* dir="auto": section names are the user's, in any script (B6). */}
      <span className="truncate" dir="auto">
        {props.children}
      </span>
      {props.end ?? null}
    </button>
  );
}

export function RowSheet(props: { readonly row: RosterRow | null; readonly sections: ReadonlyArray<string>; readonly onClose: () => void }) {
  const navigate = useNavigate();
  const phone = useIsPhoneCredential();
  const [view, setView] = useState<"actions" | "sections">("actions");
  const [draft, setDraft] = useState("");
  // Section › and Back swap the view in place: the sub-view keeps at least the actions view's
  // height, so the bottom-anchored sheet's top edge stays put, and the incoming view fades in
  // (only after a switch: the sheet's own rise covers the first view).
  const views = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<number | null>(null);
  const [switched, setSwitched] = useState(false);
  const showSections = () => {
    setHeld(views.current?.offsetHeight ?? null);
    setSwitched(true);
    setView("sections");
  };
  // Keep showing the last Bot while the sheet animates closed.
  const [shown, setShown] = useState<RosterRow | null>(props.row);
  useEffect(() => {
    if (props.row !== null) setShown(props.row);
    else {
      setView("actions");
      setDraft("");
      setHeld(null);
      setSwitched(false);
    }
  }, [props.row]);
  const row = props.row ?? shown;
  const run = (action: () => Promise<unknown>) => {
    props.onClose();
    void action();
  };
  return (
    <Drawer onOpenChange={(open) => (open ? undefined : props.onClose())} open={props.row !== null} swipeDirection="down">
      <DrawerPopup className="max-h-[92dvh] pb-[calc(env(safe-area-inset-bottom)+12px)]" data-testid="row-sheet" side="bottom">
        <DrawerHandle />
        {row ? (
          <>
            <div className="flex items-center gap-3 px-5 pt-3 pb-2">
              {view === "sections" ? (
                <button aria-label="Back" className="press -ms-2 grid size-11 place-items-center rounded-full text-strong active:bg-row-hover" onClick={() => setView("actions")} type="button">
                  <ChevronLeftIcon className="size-5" />
                </button>
              ) : (
                <RosterAvatar badge="none" row={row} size={40} />
              )}
              <div className="min-w-0 flex-1">
                <DrawerTitle className="truncate text-[17px] font-semibold text-strong" dir={view === "sections" ? undefined : "auto"}>
                  {view === "sections" ? "Move to section" : row.name}
                </DrawerTitle>
                <p className="truncate text-[13.5px] text-muted-foreground" dir="auto">
                  {view === "sections" ? row.name : row.statusLine}
                </p>
              </div>
              <SheetDone mode="phone" onDone={props.onClose} />
            </div>
            {/* The rows scroll (a long section list) before the sheet drags. */}
            <DrawerContent className="px-2 pb-2">
              <div ref={views} style={view === "sections" && held !== null ? { minHeight: held } : undefined}>
                {view === "actions" ? (
                  <div className={cn("grid gap-0.5", switched && "enter-fade")} key="actions">
                    <SheetRow icon={row.pinned ? <PinOffIcon /> : <PinIcon />} onClick={() => run(() => setPinned(row, !row.pinned))} testId="sheet-action-pin">
                      {row.pinned ? "Unpin" : "Pin to the top"}
                    </SheetRow>
                    {phone ? null : (
                      <SheetRow icon={row.primary ? <StarOffIcon /> : <StarIcon />} onClick={() => run(() => setPrimaryBot(row, !row.primary))} testId="sheet-action-primary">
                        {row.primary ? "Remove as primary" : "Make primary"}
                      </SheetRow>
                    )}
                    {row.unread && row.status !== "needs-you" ? (
                      <SheetRow icon={<CircleIcon />} onClick={() => run(() => markRead(row))} testId="sheet-action-read">
                        Mark read
                      </SheetRow>
                    ) : row.canMarkUnread ? (
                      <SheetRow icon={<CircleDotIcon />} onClick={() => run(() => markUnread(row))} testId="sheet-action-unread">
                        Mark unread
                      </SheetRow>
                    ) : null}
                    <SheetRow
                      end={
                        // Capped like the Tag row, so a long section truncates instead of squeezing "Section" (B10).
                        <span className="flex max-w-[45vw] items-center gap-1 text-[14px] text-muted-foreground">
                          <span className="truncate">{row.section ?? "None"}</span>
                          <ChevronRightIcon className="size-4 shrink-0" />
                        </span>
                      }
                      icon={<FolderInputIcon />}
                      onClick={showSections}
                      testId="sheet-action-section"
                    >
                      Section
                    </SheetRow>
                    <SheetRow
                      end={
                        <span className="flex max-w-[45vw] items-center gap-1 text-[14px] text-muted-foreground">
                          <span className="truncate" dir={row.label ? "auto" : undefined}>
                            {row.label ?? "None"}
                          </span>
                          <ChevronRightIcon className="size-4 shrink-0" />
                        </span>
                      }
                      icon={<TagIcon />}
                      onClick={() => run(async () => promptTag(row))}
                      testId="sheet-action-tag"
                    >
                      Tag
                    </SheetRow>
                    {row.stoppable ? (
                      <SheetRow icon={<SquareIcon />} onClick={() => run(() => stopBots([row.slug]))} testId="sheet-action-stop">
                        Stop
                      </SheetRow>
                    ) : null}
                    {phone ? null : (
                      <SheetRow icon={<SquarePenIcon />} onClick={() => run(() => navigate({ to: `${botPath(row.slug)}/edit` }))} testId="sheet-action-edit">
                        Edit
                      </SheetRow>
                    )}
                    <SheetRow icon={<EyeOffIcon />} onClick={() => run(() => hideBot(row))} testId="sheet-action-hide">
                      Hide
                    </SheetRow>
                  </div>
                ) : (
                  <div className={cn("grid gap-0.5", switched && "enter-fade")} key="sections">
                    {[...props.sections, null].map((name) => (
                      <SheetRow
                        end={row.section === name ? <CheckIcon className="size-4.5 text-strong" /> : null}
                        icon={<span className={cn("block size-2 rounded-full", name === null ? "border border-border" : "bg-muted-foreground/40")} />}
                        key={name ?? ""}
                        onClick={() => run(() => moveToSection(row, name))}
                      >
                        {name ?? "No section"}
                      </SheetRow>
                    ))}
                    <form
                      className="flex items-center gap-2 px-3 pt-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (draft.trim()) run(() => moveToSection(row, draft));
                      }}
                    >
                      <PlusIcon className="size-[18px] shrink-0 text-muted-foreground" />
                      <Input
                        aria-label="New section"
                        className={cn("min-w-0 flex-1 text-[16px]", PHONE_INPUT)}
                        data-testid="sheet-new-section"
                        enterKeyHint="done"
                        maxLength={SECTION_MAX}
                        onChange={(event) => setDraft(event.target.value)}
                        placeholder="New section"
                        value={draft}
                      />
                      <Button className={PHONE_TAP} disabled={!draft.trim()} type="submit">
                        Add
                      </Button>
                    </form>
                  </div>
                )}
              </div>
            </DrawerContent>
          </>
        ) : null}
      </DrawerPopup>
    </Drawer>
  );
}
