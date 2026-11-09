/**
 * `/rooms/new`: New group chat (rooms phase 1, R10; grok-visual-gap §10), a dialog over the page
 * that opened it (a route modal: Esc, the X or the backdrop land back there). A name, then 2 to 6
 * of your Claude Bots as faces you tap; the first you pick answers when nobody is mentioned (the
 * lead). The daily budget folds under "Usage" with its default. Codex Bots can't join yet (each
 * seat is isolated by its folder's own settings, which codex-bots can't take: R3), and say so.
 */
import { budgetLabel, DEFAULT_ROOM_BUDGET, MAX_ROOM_BUDGET, MIN_ROOM_BOTS, MIN_ROOM_BUDGET } from "@open-bots/bot-kit/rooms";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CODEX_BOTS_INSTANCE_ID } from "@open-bots/t3-adapter";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useState, type CSSProperties } from "react";

import { closeAppModal } from "../../app/shell/appModal";
import { useBotDirectory } from "../../lib/bots";
import { createRoom, useRooms } from "../../lib/rooms";
import { PHONE_DIALOG, PHONE_INPUT, PHONE_TAP } from "../connection/ui";

/** The line under the picker: what a group chat costs. */
export const GROUP_CHAT_USAGE_LINE = "Each Bot in a group reads every message, so group chats use more.";

export function NewRoomPage() {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  return (
    <Dialog onOpenChange={setOpen} onOpenChangeComplete={(next) => (next ? undefined : closeAppModal(router))} open={open}>
      <DialogPopup className={cn(PHONE_DIALOG, "sm:max-w-md")} data-testid="new-room">
        <NewGroupChat onDone={() => setOpen(false)} />
      </DialogPopup>
    </Dialog>
  );
}

function NewGroupChat(props: { readonly onDone: () => void }) {
  const directory = useBotDirectory();
  const { rooms, max, maxBots } = useRooms();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [picked, setPicked] = useState<ReadonlyArray<string>>([]);
  const [usage, setUsage] = useState(false);
  const [budget, setBudget] = useState(String(DEFAULT_ROOM_BUDGET / 1000));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bots = directory.records.filter((record) => record.spec !== null && record.homeThread !== null && record.state?.placement.hidden !== true);
  const codex = (slug: string) => directory.records.find((record) => record.slug === slug)?.state?.providerInstanceId === CODEX_BOTS_INSTANCE_ID;
  const toggle = (slug: string) => setPicked((current) => (current.includes(slug) ? current.filter((entry) => entry !== slug) : current.length >= maxBots ? current : [...current, slug]));
  const lead = picked[0] ?? null;
  const full = rooms.length >= max;
  const ready = name.trim() !== "" && picked.length >= MIN_ROOM_BOTS && lead !== null && !full;
  const create = async () => {
    const thousands = Number(budget);
    if (!Number.isFinite(thousands) || thousands * 1000 < MIN_ROOM_BUDGET || thousands * 1000 > MAX_ROOM_BUDGET) {
      setUsage(true);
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
  const leadName = lead === null ? null : (bots.find((record) => record.slug === lead)?.spec?.name ?? lead);
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <DialogHeader>
        <DialogTitle className="text-[19px] font-medium tracking-[-0.01em]">New group chat</DialogTitle>
        <DialogDescription className="sr-only">Name it and pick the Bots in it.</DialogDescription>
      </DialogHeader>
      <DialogPanel className="grid gap-5">
        <div className="grid gap-2">
          <Input aria-label="Name" autoFocus className={PHONE_INPUT} data-testid="new-room-name" maxLength={80} onChange={(event) => setName(event.currentTarget.value)} placeholder="Group chat name" value={name} />
          <Input aria-label="What it's for (optional)" className={PHONE_INPUT} data-testid="new-room-purpose" maxLength={400} onChange={(event) => setPurpose(event.currentTarget.value)} placeholder="What it's for (optional)" value={purpose} />
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-[13.5px] text-muted-foreground" data-testid="new-room-bots-legend">
            Bots ({MIN_ROOM_BOTS} to {maxBots})
          </legend>
          {bots.length === 0 ? (
            <p className="text-[14px] text-muted-foreground">
              No Bots to add yet.{" "}
              <Link className="font-medium text-foreground underline-offset-4 hover:underline" onClick={props.onDone} to="/bots/new">
                Make one
              </Link>
            </p>
          ) : (
            <div className="grid grid-cols-4 gap-x-2 gap-y-3 max-sm:grid-cols-3" role="group">
              {bots.map((record) => {
                const spec = record.spec!;
                const onCodex = codex(record.slug);
                const on = picked.includes(record.slug);
                const atMax = !on && picked.length >= maxBots;
                return (
                  <button
                    aria-pressed={on}
                    className="press group/face flex min-w-0 flex-col items-center gap-1.5 rounded-xl py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                    data-slug={record.slug}
                    data-testid="new-room-bot"
                    disabled={onCodex || atMax}
                    key={record.slug}
                    onClick={() => toggle(record.slug)}
                    style={spec.avatar.color ? ({ "--bot": spec.avatar.color } as CSSProperties) : undefined}
                    title={onCodex ? "Runs on Codex. Group chats take Claude Bots for now." : spec.name}
                    type="button"
                  >
                    <span
                      className={cn(
                        "grid size-13 place-items-center rounded-full transition-shadow duration-(--duration-color) ease-out",
                        on ? "shadow-[0_0_0_2px_var(--popover),0_0_0_4px_var(--bot,var(--strong))]" : "group-hover/face:shadow-[0_0_0_2px_var(--popover),0_0_0_4px_var(--border)]",
                      )}
                      data-testid="new-room-pick"
                    >
                      <BotAvatar color={spec.avatar.color} shape={spec.avatar.shape} size={44} />
                    </span>
                    <span className={cn("line-clamp-2 max-w-full text-center text-[12.5px] leading-tight text-balance [overflow-wrap:anywhere]", on ? "text-strong" : "text-muted-foreground")} dir="auto">
                      {spec.name}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </fieldset>
        <div className="grid gap-1.5">
          {leadName !== null && picked.length >= MIN_ROOM_BOTS ? (
            <p className="text-[13.5px] text-muted-foreground" data-testid="new-room-lead">
              {leadName} answers unless you @mention someone.
            </p>
          ) : null}
          <p className="text-[13.5px] text-muted-foreground">{GROUP_CHAT_USAGE_LINE}</p>
          <button
            aria-expanded={usage}
            className="flex w-fit items-center gap-1 text-[13.5px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="new-room-usage"
            onClick={() => setUsage((value) => !value)}
            type="button"
          >
            Usage
            <ChevronRightIcon className={cn("size-3.5 transition-transform duration-(--duration-color) ease-out", usage && "rotate-90")} />
          </button>
          {usage ? (
            <label className="enter-fade grid gap-1.5 pt-1 text-[13.5px] text-muted-foreground">
              Daily budget, in thousands of tokens
              <Input className={cn(PHONE_INPUT, "max-w-40")} data-testid="new-room-budget" inputMode="numeric" onChange={(event) => setBudget(event.currentTarget.value)} value={budget} />
              <span className="text-[12.5px]">At the budget the group chat pauses until tomorrow, or until you raise it.</span>
            </label>
          ) : null}
        </div>
        {full ? <p className="text-[13.5px] text-muted-foreground">You have {max} group chats, the most for now. Delete one to make another.</p> : null}
        {error ? (
          <p className="text-[13px] text-destructive-foreground" data-testid="new-room-error" role="alert">
            {error}
          </p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <Button className={cn(PHONE_TAP, "rounded-full px-4")} data-testid="new-room-create" disabled={!ready || busy} type="submit">
          {busy ? <Spinner className="size-4" /> : null}
          Create group chat
        </Button>
      </DialogFooter>
    </form>
  );
}
