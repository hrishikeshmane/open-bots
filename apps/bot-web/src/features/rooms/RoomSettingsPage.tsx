/**
 * "{Room} settings" (`/rooms/$slug/settings`), a route modal over the group chat on Settings' own
 * frame (../settings/SettingsNav, as a Bot's settings): General (the members, Delete) and Usage
 * (the day's budget; saving a higher one resumes a room it paused). `?section=` names the page.
 */
import { budgetLabel, MAX_ROOM_BUDGET, MIN_ROOM_BUDGET } from "@open-bots/bot-kit/rooms";
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { GaugeIcon, Settings2Icon } from "lucide-react";
import { useDeferredValue, useMemo, useState, type ReactElement } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { deleteRoom, resumeRoom, setRoomBudget, shortTokens, type RoomView } from "../../lib/rooms";
import { toast } from "../../lib/toast";
import { ConfirmDialog, PILL, Row, Section } from "../settings/rows";
import { SettingsModalFrame, type FrameLinkProps, type FramePage, type FrameTestIds } from "../settings/SettingsNav";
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
        <p className="px-4 text-[14px] text-muted-foreground">{status === "loading" ? "Loading…" : "This group chat isn't here. It may have been deleted."}</p>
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
  const identities = useMemberIdentities(room);
  const phone = useIsPhoneCredential();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    // Home first, so the room never reads "isn't here" under its own dialog while it goes.
    void navigate({ to: "/" });
    const result = await deleteRoom(room.slug);
    setBusy(false);
    if (result.ok) toast({ title: `Deleted ${room.name}` });
    else toast({ type: "error", title: `Couldn't delete ${room.name}`, description: result.error });
  };
  return (
    <>
      <Section id="members" title="Members">
        <MemberRows className="flex min-h-[50px] items-center gap-3 px-4" identities={identities} room={room} />
      </Section>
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

/** A day's budget as a person writes it ("500k", "2M", "1,500k", "40000"), to the thousand; null when it isn't one. */
export function parseBudget(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)([km]?)$/i.exec(text.replace(/[\s,_]/g, ""));
  if (match === null) return null;
  const unit = match[2]!.toLowerCase() === "m" ? 1_000_000 : match[2]!.toLowerCase() === "k" ? 1_000 : 1;
  return Math.round((Number(match[1]) * unit) / 1_000) * 1_000;
}

/** What today used of the budget, in a person's words: "Nothing used today", "16% used today". */
export function usedToday(spent: number, limit: number): string {
  if (spent <= 0) return "Nothing used today";
  const percent = Math.round((spent / limit) * 100);
  return percent < 1 ? "Under 1% used today" : `${percent}% used today`;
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
    const tokens = parseBudget(value);
    if (tokens === null || tokens < MIN_ROOM_BUDGET || tokens > MAX_ROOM_BUDGET) {
      setError(`From ${budgetLabel(MIN_ROOM_BUDGET)} to ${budgetLabel(MAX_ROOM_BUDGET)} tokens a day.`);
      return;
    }
    setBusy(true);
    setError(null);
    const saved = await setRoomBudget(room.slug, tokens);
    if (saved.ok && paused) {
      const resumed = await resumeRoom(room.slug);
      if (!resumed.ok) toast({ type: "error", title: resumed.error });
    }
    setBusy(false);
    if (!saved.ok) setError(saved.error);
    else toast({ title: paused ? `${room.name} is going again` : "Budget saved" });
  };
  return (
    <Section id="budget" title="Daily budget">
      <Row description={`${shortTokens(room.budget.spent)} of ${shortTokens(room.budget.limit)} tokens. Every member's turn here counts.`} testId="room-settings-budget" title={usedToday(room.budget.spent, room.budget.limit)} />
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
        description={error ?? (phone ? "Change it on your computer." : paused ? "It paused at today's budget. Raise it to go on now, or it starts again tomorrow." : "Tokens a day, like 500k or 2M. At the budget it pauses until tomorrow.")}
        title="Budget"
      />
    </Section>
  );
}
