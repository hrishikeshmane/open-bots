/**
 * A roster row's actions as menu items: right-click (context menu) and the hover "…" button render
 * the same list. Pin, hide, section and the primary star are BotState (~/lib/bots `updateBotState`,
 * `setPrimary`); read state is
 * T3's; Edit, Duplicate, Export and Delete open the bots feature's pages.
 */
import type { RosterRow } from "@open-bots/bot-kit/roster";
import { MenuItem, MenuPopup, MenuSeparator, MenuSub, MenuSubPopup, MenuSubTrigger } from "@open-bots/bot-ui/components/menu";
import { useNavigate } from "@tanstack/react-router";
import type { RefObject } from "react";
import {
  CheckIcon,
  CircleDotIcon,
  CircleIcon,
  CopyIcon,
  EyeOffIcon,
  FolderInputIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  ShareIcon,
  SquareIcon,
  SquarePenIcon,
  StarIcon,
  StarOffIcon,
  TagIcon,
  Trash2Icon,
} from "lucide-react";

import { hideBot, markRead, markUnread, moveToSection, setPinned, setPrimaryBot, stopBots } from "./actions";
import { botPath } from "./model";
import { promptNewSection, promptTag } from "./ui";
import { useIsPhoneCredential } from "../../connection/control";

export function RowMenuItems(props: { readonly row: RosterRow; readonly sections: ReadonlyArray<string> }) {
  const { row } = props;
  const navigate = useNavigate();
  const phone = useIsPhoneCredential();
  return (
    <>
      <MenuItem data-testid="row-action-pin" onClick={() => void setPinned(row, !row.pinned)}>
        {row.pinned ? <PinOffIcon /> : <PinIcon />}
        {row.pinned ? "Unpin" : "Pin"}
      </MenuItem>
      {/* The primary Bot's star (bots/primary.ts; T3's favourite star): the computer's, like a Bot's settings. */}
      {phone ? null : (
        <MenuItem data-testid="row-action-primary" onClick={() => void setPrimaryBot(row, !row.primary)}>
          {row.primary ? <StarOffIcon /> : <StarIcon />}
          {row.primary ? "Remove as primary" : "Make primary"}
        </MenuItem>
      )}
      {row.unread && row.status !== "needs-you" ? (
        <MenuItem data-testid="row-action-read" onClick={() => void markRead(row)}>
          <CircleIcon />
          Mark read
        </MenuItem>
      ) : row.canMarkUnread ? (
        <MenuItem data-testid="row-action-unread" onClick={() => void markUnread(row)}>
          <CircleDotIcon />
          Mark unread
        </MenuItem>
      ) : null}
      <MenuSub>
        <MenuSubTrigger data-testid="row-action-section">
          <FolderInputIcon />
          Move to section
        </MenuSubTrigger>
        <MenuSubPopup>
          {props.sections.map((name) => (
            <MenuItem key={name} onClick={() => void moveToSection(row, name)}>
              {row.section === name ? <CheckIcon /> : <span className="size-4" />}
              <span className="truncate" dir="auto">
                {name}
              </span>
            </MenuItem>
          ))}
          <MenuItem onClick={() => void moveToSection(row, null)}>
            {row.section === null ? <CheckIcon /> : <span className="size-4" />}
            No section
          </MenuItem>
          <MenuSeparator />
          <MenuItem data-testid="row-action-new-section" onClick={() => promptNewSection(row)}>
            <PlusIcon />
            New section…
          </MenuItem>
        </MenuSubPopup>
      </MenuSub>
      <MenuItem data-testid="row-action-tag" onClick={() => promptTag(row)}>
        <TagIcon />
        {row.label ? "Change tag…" : "Tag…"}
      </MenuItem>
      {row.stoppable ? (
        <MenuItem data-testid="row-action-stop" onClick={() => void stopBots([row.slug])}>
          <SquareIcon />
          Stop
        </MenuItem>
      ) : null}
      <MenuSeparator />
      {/* The lifecycle pages are the bots feature's (F2); the menu only opens them. A phone can't use them. */}
      {phone ? null : (
        <>
          <MenuItem data-testid="row-action-edit" onClick={() => void navigate({ to: `${botPath(row.slug)}/edit` })}>
            <SquarePenIcon />
            Rename and edit…
          </MenuItem>
          <MenuItem onClick={() => void navigate({ to: `${botPath(row.slug)}/duplicate` })}>
            <CopyIcon />
            Duplicate…
          </MenuItem>
          <MenuItem onClick={() => void navigate({ to: `${botPath(row.slug)}/export` })}>
            <ShareIcon />
            Export…
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      <MenuItem data-testid="row-action-hide" onClick={() => void hideBot(row)}>
        <EyeOffIcon />
        Hide
      </MenuItem>
      {phone ? null : (
        <MenuItem onClick={() => void navigate({ to: `${botPath(row.slug)}/delete` })} variant="destructive">
          <Trash2Icon />
          Delete…
        </MenuItem>
      )}
    </>
  );
}

export function RowMenuPopup(props: {
  readonly row: RosterRow;
  readonly sections: ReadonlyArray<string>;
  readonly context?: boolean;
  /** Where focus goes when the menu closes (the row's link: its buttons hide once it closes). */
  readonly finalFocus?: RefObject<HTMLElement | null>;
}) {
  return (
    <MenuPopup
      align="start"
      className="min-w-44"
      data-testid="row-menu"
      finalFocus={props.finalFocus}
      side={props.context ? "bottom" : "right"}
      sideOffset={props.context ? 2 : 6}
    >
      <RowMenuItems row={props.row} sections={props.sections} />
    </MenuPopup>
  );
}
