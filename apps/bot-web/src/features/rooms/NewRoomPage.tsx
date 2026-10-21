/**
 * `/rooms/new`: make a room (rooms phase 1, R10): a name, 2-6 of your Claude Bots, the lead (who
 * answers when nobody is mentioned) and a daily budget. Codex Bots can't join yet (each seat is
 * isolated by its folder's own settings, which codex-bots can't take: R3), and say so.
 */
import { budgetLabel, DEFAULT_ROOM_BUDGET, MAX_ROOM_BUDGET, MIN_ROOM_BOTS, MIN_ROOM_BUDGET } from "@open-bots/bot-kit/rooms";
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CODEX_BOTS_INSTANCE_ID } from "@open-bots/t3-adapter";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useBotDirectory } from "../../lib/bots";
import { createRoom, useRooms } from "../../lib/rooms";
import { PHONE_INPUT, PHONE_TAP } from "../connection/ui";

export function NewRoomPage() {
  const directory = useBotDirectory();
  const { rooms, max, maxBots: MAX_BOTS } = useRooms();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [picked, setPicked] = useState<ReadonlyArray<string>>([]);
  const [lead, setLead] = useState<string | null>(null);
  const [budget, setBudget] = useState(String(DEFAULT_ROOM_BUDGET / 1000));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bots = directory.records.filter((record) => record.spec !== null && record.homeThread !== null && record.state?.placement.hidden !== true);
  const codex = (slug: string) => directory.records.find((record) => record.slug === slug)?.state?.providerInstanceId === CODEX_BOTS_INSTANCE_ID;
  const toggle = (slug: string) => {
    setPicked((current) => {
      const next = current.includes(slug) ? current.filter((entry) => entry !== slug) : current.length >= MAX_BOTS ? current : [...current, slug];
      if (lead === null || !next.includes(lead)) setLead(next[0] ?? null);
      return next;
    });
  };
  const full = rooms.length >= max;
  const ready = name.trim() !== "" && picked.length >= MIN_ROOM_BOTS && lead !== null && !full;
  const create = async () => {
    const thousands = Number(budget);
    if (!Number.isFinite(thousands) || thousands * 1000 < MIN_ROOM_BUDGET || thousands * 1000 > MAX_ROOM_BUDGET) {
      setError(`The budget is from ${budgetLabel(MIN_ROOM_BUDGET)} to ${budgetLabel(MAX_ROOM_BUDGET)} tokens a day.`);
      return;
    }
    if (!ready || lead === null) return;
    setBusy(true);
    setError(null);
    const result = await createRoom({ name: name.trim(), purpose: purpose.trim(), bots: picked, lead, budget: Math.round(thousands) * 1000 });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    void navigate({ to: "/rooms/$slug", params: { slug: result.value.slug } });
  };
  return (
    <>
      <PageHeader noDetailsToggle title="New room" />
      <PageBody narrow>
        <div className="grid gap-6" data-testid="new-room">
          <label className="grid gap-1.5">
            <span className="text-[13px] font-medium text-strong max-md:text-[15px]">Name</span>
            <Input className={PHONE_INPUT} data-testid="new-room-name" maxLength={80} onChange={(event) => setName(event.currentTarget.value)} placeholder="Launch crew" value={name} />
          </label>
          <label className="grid gap-1.5">
            <span className="text-[13px] font-medium text-strong max-md:text-[15px]">What it's for (optional)</span>
            <Input className={PHONE_INPUT} data-testid="new-room-purpose" maxLength={400} onChange={(event) => setPurpose(event.currentTarget.value)} placeholder="Plan and write the launch post" value={purpose} />
          </label>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-[13px] font-medium text-strong max-md:text-[15px]" data-testid="new-room-bots-legend">
              Bots ({MIN_ROOM_BOTS} to {MAX_BOTS})
            </legend>
            <div className="grid gap-px rounded-xl border border-border-soft bg-surface p-1">
              {bots.length === 0 ? <p className="p-3 text-[13px] text-muted-foreground">Make a Bot or two first.</p> : null}
              {bots.map((record) => {
                const spec = record.spec!;
                const onCodex = codex(record.slug);
                const on = picked.includes(record.slug);
                return (
                  <div className={cn("flex items-center gap-3 rounded-lg px-2.5 py-2 max-md:min-h-12", on && "bg-row-active")} data-testid="new-room-bot" data-slug={record.slug} key={record.slug}>
                    <label className={cn("flex min-w-0 flex-1 items-center gap-3", onCodex ? "cursor-not-allowed opacity-60" : "cursor-pointer")}>
                      <input checked={on} className="size-4 accent-(--bot)" data-testid="new-room-pick" disabled={onCodex || (!on && picked.length >= MAX_BOTS)} onChange={() => toggle(record.slug)} type="checkbox" />
                      <BotAvatar color={spec.avatar.color} shape={spec.avatar.shape} size={22} />
                      <span className="min-w-0">
                        <span className="block truncate text-[13.5px] font-medium text-strong max-md:text-[15px]">{spec.name}</span>
                        {onCodex ? <span className="block text-xs text-muted-foreground">Runs on Codex. Rooms take Claude Bots for now.</span> : null}
                      </span>
                    </label>
                    {on ? (
                      <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground max-md:text-[13px]">
                        <input checked={lead === record.slug} data-testid="new-room-lead" name="lead" onChange={() => setLead(record.slug)} type="radio" />
                        Lead
                      </label>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </fieldset>
          <label className="grid gap-1.5">
            <span className="text-[13px] font-medium text-strong max-md:text-[15px]">Daily budget (thousands of tokens)</span>
            <Input className={cn(PHONE_INPUT, "max-w-40")} data-testid="new-room-budget" inputMode="numeric" onChange={(event) => setBudget(event.currentTarget.value)} value={budget} />
            <span className="text-xs text-muted-foreground">At the budget the room pauses until tomorrow, or until you raise it.</span>
          </label>
          {full ? <p className="text-xs text-muted-foreground">You have {max} rooms, the most for now. Delete one to make another.</p> : null}
          {error ? (
            <p className="text-xs text-destructive-foreground" data-testid="new-room-error" role="alert">
              {error}
            </p>
          ) : null}
          <div>
            <Button className={PHONE_TAP} data-testid="new-room-create" disabled={!ready || busy} onClick={() => void create()}>
              {busy ? <Spinner className="size-4" /> : null}
              Make the room
            </Button>
          </div>
        </div>
      </PageBody>
    </>
  );
}
