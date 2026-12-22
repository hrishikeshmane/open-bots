/**
 * "{Room} settings" (`/rooms/$slug/settings`), a route modal over the group chat on Settings' own
 * frame (../settings/SettingsNav, as a Bot's settings): General (its name, saved on blur and Enter;
 * the members, each with Remove, and Add a Bot; Delete) and Usage (the day's budget; saving a higher
 * one resumes a room it paused). A phone reads them; changing them is the computer's. `?section=`
 * names the page.
 */
import { budgetLabel, MAX_ROOM_BUDGET, MIN_ROOM_BOTS, MIN_ROOM_BUDGET } from "@open-bots/bot-kit/rooms";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CODEX_BOTS_INSTANCE_ID } from "@open-bots/t3-adapter";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { GaugeIcon, PlusIcon, Settings2Icon } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import { changeRoomMember, deleteRoom, renameRoom, resumeRoom, setRoomBudget, shortTokens, useRooms, type RoomView } from "../../lib/rooms";
import { toast } from "../../lib/toast";
import { PHONE_INPUT } from "../connection/ui";
import { ConfirmDialog, PILL, Row, SavedMark, SECONDARY, Section, useSavedFlash } from "../settings/rows";
import { SettingsModalFrame, type FrameLinkProps, type FramePage, type FrameTestIds } from "../settings/SettingsNav";
import { roomCandidates } from "./roomCandidates";
import { MemberRows, useMemberIdentities, useShownRoom } from "./RoomPanel";
import { roomSettingsPageOf } from "./roomSettings";

const PAGES: ReadonlyArray<FramePage> = [
  { id: "general", title: "General", icon: Settings2Icon },
  { id: "usage", title: "Usage", icon: GaugeIcon },
];
const TEST_IDS: FrameTestIds = { nav: "room-settings-nav", item: "room-settings-nav-item", chips: "room-settings-chips", page: "room-settings" };

/** `/rooms/$slug/settings`: "{Room} settings", a route modal over the room. */
export function RoomSettingsPage() {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const search = useSearch({ strict: false }) as { section?: string };
  const section = roomSettingsPageOf(search.section);
  // The page on screen trails the address (SettingsNav): the old page stays until the next has rendered.
  const shown = useDeferredValue(section);
  const { room, status } = useShownRoom(slug);
  const name = room?.name ?? "Group chat";
  const link = useMemo(() => (id: string, linkProps: FrameLinkProps): ReactElement => <Link {...linkProps} params={{ slug }} replace search={{ section: id }} to="/rooms/$slug/settings" />, [slug]);
  return (
    <SettingsModalFrame current={section} label={`${name} settings`} link={link} navLabel={name} pages={PAGES} shown={shown} testIds={TEST_IDS}>
      {room === null ? (
        <p className="px-4 text-14 text-muted-foreground">{status === "loading" ? "Loading…" : "This group chat isn't here. It may have been deleted."}</p>
      ) : shown === "usage" ? (
        <UsagePage key={room.slug} room={room} />
      ) : (
        <GeneralPage room={room} />
      )}
    </SettingsModalFrame>
  );
}

function GeneralPage(props: { readonly room: RoomView }) {
  const { room } = props;
  const phone = useIsPhoneCredential();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    // Home first, so the room never reads "isn't here" under its own dialog while it goes; in the
    // settings' place, so Back doesn't return to them (as a deleted Bot's: deleteFlow.ts).
    void navigate({ to: "/", replace: true });
    const result = await deleteRoom(room.slug);
    setBusy(false);
    if (result.ok) toast({ title: `Deleted ${room.name}` });
    else toast({ type: "error", title: `Couldn't delete ${room.name}`, description: result.error });
  };
  return (
    <>
      <NameSection phone={phone} room={room} />
      <MembersSection phone={phone} room={room} />
      {phone ? null : (
        <Section id="delete" title="Delete">
          <Row
            control={
              <Button className={cn(PILL, "bg-control text-destructive-foreground")} data-testid="room-delete" onClick={() => setConfirm(true)} size="xs" variant="ghost">
                Delete
              </Button>
            }
            description="The Bots, their memory and their own chats stay."
            title={`Delete ${room.name}`}
          />
        </Section>
      )}
      <ConfirmDialog
        busy={busy}
        confirm={`Delete ${room.name}`}
        description="Its messages and the members' notes and chats here go. The Bots, their memory and their own chats stay."
        onConfirm={() => void remove()}
        onOpenChange={setConfirm}
        open={confirm}
        testId="room-delete-confirm"
        title={`Delete ${room.name}?`}
      />
    </>
  );
}

/** The room's name, edited in place (Settings' own name field): saved on blur and Enter, Escape puts the saved one back. */
function NameSection(props: { readonly room: RoomView; readonly phone: boolean }) {
  const { room } = props;
  const [draft, setDraft] = useState(room.name);
  const [error, setError] = useState<string | null>(null);
  const editing = useRef(false);
  const [shown, flash] = useSavedFlash();
  useEffect(() => {
    if (!editing.current) setDraft(room.name);
  }, [room.name]);
  const save = async (value: string) => {
    editing.current = false;
    const next = value.replace(/\s+/gu, " ").trim();
    if (next === room.name) return setDraft(room.name);
    if (next === "") {
      setDraft(room.name);
      return setError("A group chat needs a name.");
    }
    const result = await renameRoom(room.slug, next);
    if (result.ok) {
      setError(null);
      flash();
    } else setError(result.error);
  };
  return (
    <Section id="name" title="Name">
      <div className="grid gap-0.5 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Input
            aria-label="Group chat name"
            className={cn(
              "-ms-2 max-w-80 rounded-lg border-transparent bg-transparent text-15 text-strong shadow-none has-disabled:opacity-100 sm:text-15 not-focus-within:hover:bg-row-hover dark:bg-transparent [&_[data-slot=input]]:px-2 before:hidden",
              PHONE_INPUT,
            )}
            data-testid="room-name-input"
            disabled={props.phone}
            maxLength={80}
            onBlur={(event) => void save(event.currentTarget.value)}
            onChange={(event) => {
              editing.current = true;
              setDraft(event.currentTarget.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === "Escape" && editing.current) {
                // Keeps the dialog open: this Escape only undoes the typing.
                event.preventDefault();
                event.stopPropagation();
                editing.current = false;
                setDraft(room.name);
                setError(null);
              }
            }}
            value={draft}
          />
          <SavedMark shown={shown} testId="room-name-saved" />
        </div>
        <p className="text-13 text-muted-foreground">
          {error !== null ? (
            <span className="text-error-foreground" data-testid="room-name-error" role="alert">
              {error}
            </span>
          ) : props.phone ? (
            "Rename it on your computer."
          ) : (
            "Its Bots see the new name on their next turn."
          )}
        </p>
      </div>
    </Section>
  );
}

/** Members: each with Remove (never below two), then Add a Bot (Claude Bots not in it yet). */
function MembersSection(props: { readonly room: RoomView; readonly phone: boolean }) {
  const { room } = props;
  const identities = useMemberIdentities(room);
  const directory = useBotDirectory();
  const { maxBots } = useRooms();
  const [busy, setBusy] = useState<string | null>(null);
  // The Bot the confirm names stays set while it closes (its words never flip on the way out).
  const [leaving, setLeaving] = useState<{ readonly slug: string; readonly name: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const candidates = roomCandidates(directory, { codexInstanceId: CODEX_BOTS_INSTANCE_ID, exclude: room.members.map((member) => member.slug) });
  const few = room.members.length <= MIN_ROOM_BOTS;
  const full = room.members.length >= maxBots;
  const change = async (kind: "add" | "remove", slug: string, name: string) => {
    setBusy(slug);
    const result = await changeRoomMember(room.slug, kind, slug);
    setBusy(null);
    setConfirming(false);
    if (result.ok) toast({ title: kind === "add" ? `${name} joined ${room.name}` : `${name} left ${room.name}` });
    else toast({ type: "error", title: kind === "add" ? `Couldn't add ${name}` : `Couldn't take ${name} out`, description: result.error });
  };
  const addable = candidates.status === "ready" ? candidates.bots : [];
  return (
    <Section id="members" title={`Members (${room.members.length} of ${maxBots})`}>
      <MemberRows
        className="flex min-h-[50px] items-center gap-3 px-4"
        control={
          props.phone
            ? undefined
            : (member, name) => (
                <Button
                  className={SECONDARY}
                  data-slug={member.slug}
                  data-testid="room-member-remove"
                  disabled={few || busy !== null}
                  onClick={() => {
                    setLeaving({ slug: member.slug, name });
                    setConfirming(true);
                  }}
                  size="xs"
                  title={few ? `A group chat needs at least ${MIN_ROOM_BOTS} Bots. Add one first.` : `Take ${name} out`}
                  variant="ghost"
                >
                  Remove
                </Button>
              )
        }
        identities={identities}
        room={room}
      />
      {props.phone ? (
        <p className="px-4 py-3 text-13 text-muted-foreground">Change who is in it on your computer.</p>
      ) : (
        <Menu>
          <MenuTrigger
            render={
              <button
                className="flex min-h-[50px] w-full items-center gap-3 px-4 text-start text-15 text-foreground outline-none hover:bg-row-hover focus-visible:bg-row-hover disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                data-testid="room-member-add"
                disabled={full || busy !== null || candidates.status !== "ready" || addable.length === 0}
                type="button"
              >
                <span aria-hidden className="grid size-5 place-items-center rounded-full bg-control text-muted-foreground">
                  <PlusIcon className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate">Add a Bot</span>
                <span className="shrink-0 text-13 text-muted-foreground" data-testid="room-member-add-note">
                  {full ? `Up to ${maxBots}` : candidates.status === "loading" ? "Loading…" : addable.length === 0 ? "No other Bots yet" : null}
                </span>
              </button>
            }
          />
          <MenuPopup align="start" className="min-w-60">
            {addable.map((bot) => (
              <MenuItem data-slug={bot.slug} data-testid="room-member-add-option" disabled={bot.codex} key={bot.slug} onClick={() => void change("add", bot.slug, bot.name)}>
                <BotAvatar color={bot.avatar.color} shape={bot.avatar.shape} size={20} />
                <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                {bot.codex ? <MenuItemDetail>Runs on Codex</MenuItemDetail> : null}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      )}
      <ConfirmDialog
        busy={busy !== null}
        confirm="Remove"
        description={`Its notes and chats in this group chat go. ${leaving?.name ?? "The Bot"}, its memory and its own chats stay.`}
        onConfirm={() => (leaving === null ? undefined : void change("remove", leaving.slug, leaving.name))}
        onOpenChange={setConfirming}
        open={confirming}
        testId="room-member-remove-confirm"
        title={`Take ${leaving?.name ?? "this Bot"} out of ${room.name}?`}
      />
    </Section>
  );
}

/** A day's budget as a person writes it ("500k", "2M", "1,500k", "40000"), to the thousand; null when it isn't one. */
export function parseBudget(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)([km]?)$/i.exec(text.replace(/[\s,_]/g, ""));
  if (match === null) return null;
  const unit = match[2]!.toLowerCase() === "m" ? 1_000_000 : match[2]!.toLowerCase() === "k" ? 1_000 : 1;
  return Math.round((Number(match[1]) * unit) / 1_000) * 1_000;
}

/**
 * What Save does with the budget field: an error to show, nothing (the budget it already has: no
 * save and no "Budget saved"), or the tokens to save. A room paused at its budget always saves (it resumes).
 */
export function budgetSave(text: string, room: { readonly limit: number; readonly paused: boolean }): { readonly error: string } | { readonly tokens: number } | null {
  const tokens = parseBudget(text);
  if (tokens === null || tokens < MIN_ROOM_BUDGET || tokens > MAX_ROOM_BUDGET) return { error: `From ${budgetLabel(MIN_ROOM_BUDGET)} to ${budgetLabel(MAX_ROOM_BUDGET)} tokens a day.` };
  return tokens === room.limit && !room.paused ? null : { tokens };
}

/**
 * The line under today's use: the tokens, and how many replies are counted at a guess because what
 * they used couldn't be read (the fake agent, an ACP agent): the same count that pauses the room.
 */
export function usedLine(budget: Pick<RoomView["budget"], "spent" | "limit" | "estimated">): string {
  const base = `${shortTokens(budget.spent)} of ${shortTokens(budget.limit)} tokens. Every member's turn here counts.`;
  if (budget.estimated <= 0) return base;
  return `${base} ${budget.estimated === 1 ? "1 reply is" : `${budget.estimated} replies are`} counted at a guess: what ${budget.estimated === 1 ? "it" : "they"} used couldn't be read.`;
}

/**
 * What today used of the budget, in a person's words: "Nothing used today", "16% used today". At or
 * past it, words and not a share ("640% used today" read as a fault, QA c-13); the line under it
 * gives the tokens. Under the budget it never rounds up to "100%".
 */
export function usedToday(spent: number, limit: number): string {
  if (spent <= 0) return "Nothing used today";
  if (spent > limit) return "Over today's budget";
  if (spent === limit) return "All of today's budget used";
  const percent = Math.min(99, Math.round((spent / limit) * 100));
  return percent < 1 ? "Under 1% used today" : `${percent}% used today`;
}

/**
 * The Budget row's line while you type: a budget under what today already used pauses the group
 * chat at its next message, so it says so before Save (QA c-13). Null: the usual line.
 */
export function lowerBudgetNote(text: string, budget: { readonly spent: number; readonly limit: number }): string | null {
  const tokens = parseBudget(text);
  // One Save would refuse (outside 10k–10M) gets Save's own error, not this.
  if (tokens === null || tokens < MIN_ROOM_BUDGET || tokens > MAX_ROOM_BUDGET || tokens === budget.limit || tokens > budget.spent) return null;
  return `It used ${shortTokens(budget.spent)} today, so the next message pauses it until tomorrow or until you raise it.`;
}

/** The day's budget: what today used, and the limit, saved on Save; a room paused at it goes again. */
function UsagePage(props: { readonly room: RoomView }) {
  const { room } = props;
  const phone = useIsPhoneCredential();
  const paused = room.state === "paused" && room.pausedReason === "budget";
  // A room paused at its budget offers twice it (never past the most a room takes).
  const [value, setValue] = useState(() => budgetLabel(paused ? Math.min(room.budget.limit * 2, MAX_ROOM_BUDGET) : room.budget.limit));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const next = budgetSave(value, { limit: room.budget.limit, paused });
    if (next !== null && "error" in next) {
      setError(next.error);
      return;
    }
    setError(null);
    if (next === null) return;
    setBusy(true);
    const saved = await setRoomBudget(room.slug, next.tokens);
    if (saved.ok && paused) {
      const resumed = await resumeRoom(room.slug);
      if (!resumed.ok) toast({ type: "error", title: resumed.error });
    }
    setBusy(false);
    if (!saved.ok) setError(saved.error);
    else toast({ title: paused ? `${room.name} is going again` : "Budget saved" });
  };
  const resumeHere = async () => {
    setBusy(true);
    const resumed = await resumeRoom(room.slug);
    setBusy(false);
    toast(resumed.ok ? { title: `${room.name} is going again` } : { type: "error", title: resumed.error });
  };
  return (
    <Section id="budget" title="Daily budget">
      <Row description={usedLine(room.budget)} testId="room-settings-budget" title={usedToday(room.budget.spent, room.budget.limit)} />
      {room.state === "paused" && room.pausedReason === "usage" ? (
        <Row
          control={
            <Button className={cn(PILL, "bg-control")} data-testid="room-settings-usage-resume" disabled={busy} onClick={() => void resumeHere()} size="xs" variant="ghost">
              Resume
            </Button>
          }
          description="It couldn't count what the last reply used, so nothing more runs until you resume."
          testId="room-settings-usage-paused"
          title="Paused"
        />
      ) : null}
      <Row
        control={
          phone ? null : (
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <Input aria-label="Tokens a day" className="w-24" data-testid="room-budget-input" onChange={(event) => setValue(event.currentTarget.value)} size="sm" value={value} />
              <Button className={cn(PILL, "bg-control")} data-testid="room-budget-save" disabled={busy} size="xs" type="submit" variant="ghost">
                {paused ? "Raise and resume" : "Save"}
              </Button>
            </form>
          )
        }
        description={error ?? (phone ? "Change it on your computer." : paused ? "It paused at today's budget. Raise it to go on now, or it starts again tomorrow." : (lowerBudgetNote(value, room.budget) ?? "Tokens a day, like 500k or 2M. At the budget it pauses until tomorrow."))}
        title="Budget"
      />
    </Section>
  );
}
