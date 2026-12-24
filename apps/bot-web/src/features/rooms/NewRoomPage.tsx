/**
 * `/rooms/new`: New group chat (rooms phase 1, R10; grok-visual-gap §10), a dialog over the page
 * that opened it (a route modal: Esc, the X or the backdrop land back there). A name, then 2 to 6
 * of your Claude Bots as faces you tap; the first you pick answers when nobody is mentioned (the
 * lead). Until Create can go, a line says what is missing ("Pick at least 2 Bots."); while the
 * Bots are read, the faces are placeholders, never "No Bots to add yet". The daily budget folds under "Usage" with its default. Codex Bots can't join yet (each
 * seat is isolated by its folder's own settings, which codex-bots can't take: R3), and say so.
 */
import { budgetLabel, DEFAULT_ROOM_BUDGET, MAX_ROOM_BUDGET, MIN_ROOM_BOTS, MIN_ROOM_BUDGET } from "@open-bots/bot-kit/rooms";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { focusToGiveBack } from "@open-bots/bot-ui/components/AppRouteModal";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Input } from "@open-bots/bot-ui/components/input";
import { Skeleton } from "@open-bots/bot-ui/components/skeleton";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CODEX_BOTS_INSTANCE_ID } from "@open-bots/t3-adapter";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import { closeAppModal } from "../../app/shell/appModal";
import { requestComposerFocus } from "../chat/composerDraft";
import { useBotDirectory } from "../../lib/bots";
import { createRoom, useRooms } from "../../lib/rooms";
import { PHONE_DIALOG, PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { clearNewRoomDraft, readNewRoomDraft, writeNewRoomDraft } from "./newRoomDraft";
import { createBlocker, roomCandidates } from "./roomCandidates";

/** The line under the picker: what a group chat costs. */
export const GROUP_CHAT_USAGE_LINE = "Each Bot that answers also reads what the others wrote, so group chats use more than a chat with one Bot.";

export function NewRoomPage() {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  // Closed (Esc, the X, the backdrop): the focus goes back to what opened it, else to the button of
  // the modal it was opened from (New Bot's "New group chat" is gone by then), never to the page.
  // Read after the commit, as AppRouteModal reads it: by then New Bot's modal, which this one
  // replaces, has gone and handed on the button that opened it.
  const giveBack = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    giveBack.current = focusToGiveBack();
  }, []);
  // As it goes (closed, or a group chat made: its composer takes the focus instead), after the
  // commit, so the page behind is no longer inert: Base UI's own return would land on an inert page.
  const made = useRef(false);
  useEffect(
    () => () => {
      const target = giveBack.current;
      const lost = document.activeElement === null || document.activeElement === document.body;
      if (!made.current && lost && target?.isConnected && target.closest("[inert]") === null) target.focus({ preventScroll: true });
    },
    [],
  );
  return (
    <Dialog onOpenChange={setOpen} onOpenChangeComplete={(next) => (next ? undefined : closeAppModal(router))} open={open}>
      <DialogPopup className={cn(PHONE_DIALOG, "sm:max-w-md")} data-testid="new-room" finalFocus={false}>
        <NewGroupChat onDone={() => setOpen(false)} onMade={() => void (made.current = true)} />
      </DialogPopup>
    </Dialog>
  );
}

function NewGroupChat(props: { readonly onDone: () => void; readonly onMade: () => void }) {
  const directory = useBotDirectory();
  const { rooms, max, maxBots } = useRooms();
  const navigate = useNavigate();
  // What was filled in before a tap outside, Esc or a reload closed it comes back (newRoomDraft.ts).
  const [kept] = useState(readNewRoomDraft);
  const [name, setName] = useState(kept?.name ?? "");
  const [purpose, setPurpose] = useState(kept?.purpose ?? "");
  const [picked, setPicked] = useState<ReadonlyArray<string>>(kept?.picked ?? []);
  const [usage, setUsage] = useState(false);
  const [budget, setBudget] = useState(kept?.budget ?? String(DEFAULT_ROOM_BUDGET / 1000));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const candidates = roomCandidates(directory, { codexInstanceId: CODEX_BOTS_INSTANCE_ID });
  const bots = candidates.status === "ready" ? candidates.bots : [];
  // A kept pick of a Bot that is gone (deleted, hidden, now a Codex Bot) is dropped once the Bots are read.
  useEffect(() => {
    if (candidates.status !== "ready") return;
    const here = new Set(bots.map((bot) => bot.slug));
    setPicked((current) => (current.every((slug) => here.has(slug)) ? current : current.filter((slug) => here.has(slug))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidates.status, bots.map((bot) => bot.slug).join("\u0000")]);
  useEffect(() => writeNewRoomDraft({ name, purpose, picked, budget }, String(DEFAULT_ROOM_BUDGET / 1000)), [name, purpose, picked, budget]);
  const toggle = (slug: string) => setPicked((current) => (current.includes(slug) ? current.filter((entry) => entry !== slug) : current.length >= maxBots ? current : [...current, slug]));
  const lead = picked[0] ?? null;
  const full = rooms.length >= max;
  const blocker = createBlocker({ name, picked: picked.length, min: MIN_ROOM_BOTS, full, max });
  const ready = blocker === null && lead !== null;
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
    clearNewRoomDraft();
    // The new group chat opens ready to type in, as a new chat does.
    requestComposerFocus(`room:${result.value.slug}`);
    props.onMade();
    // In the form's place: Back is the page before it, not an empty form.
    void navigate({ to: "/rooms/$slug", params: { slug: result.value.slug }, replace: true });
  };
  const leadName = lead === null ? null : (bots.find((bot) => bot.slug === lead)?.name ?? lead);
  // At the cap there is nothing to fill in: say so first, not under the fold after the form.
  if (full) {
    return (
      <>
        <DialogHeader>
          <DialogTitle className="text-19 font-medium tracking-[-0.01em]">New group chat</DialogTitle>
          <DialogDescription className="text-14 text-muted-foreground" data-testid="new-room-why">
            {blocker}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button className={cn(PHONE_TAP, "rounded-full px-4")} data-testid="new-room-full-close" onClick={props.onDone} variant="outline">
            Close
          </Button>
        </DialogFooter>
      </>
    );
  }
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <DialogHeader>
        <DialogTitle className="text-19 font-medium tracking-[-0.01em]">New group chat</DialogTitle>
        <DialogDescription className="sr-only">Name it and pick the Bots in it.</DialogDescription>
      </DialogHeader>
      <DialogPanel className="grid gap-5">
        <div className="grid gap-2">
          <Input aria-label="Name" autoFocus className={PHONE_INPUT} data-testid="new-room-name" maxLength={80} onChange={(event) => setName(event.currentTarget.value)} placeholder="Group chat name" value={name} />
          <Input aria-label="What it's for (optional)" className={PHONE_INPUT} data-testid="new-room-purpose" maxLength={400} onChange={(event) => setPurpose(event.currentTarget.value)} placeholder="What it's for (optional)" value={purpose} />
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-13.5 text-muted-foreground" data-testid="new-room-bots-legend">
            Bots ({MIN_ROOM_BOTS} to {maxBots})
          </legend>
          {candidates.status === "loading" ? (
            <div aria-busy="true" className="grid grid-cols-4 gap-x-2 gap-y-3 max-sm:grid-cols-3" data-testid="new-room-loading">
              <span className="sr-only">Loading your Bots…</span>
              {[0, 1, 2, 3].map((index) => (
                <span aria-hidden="true" className="flex flex-col items-center gap-1.5 py-1" key={index}>
                  <Skeleton className="size-11 rounded-full" />
                  <Skeleton className="h-3 w-14 rounded-full" />
                </span>
              ))}
            </div>
          ) : candidates.status === "error" ? (
            <p className="text-14 text-muted-foreground" data-testid="new-room-bots-error" role="alert">
              {candidates.error}
            </p>
          ) : bots.length === 0 ? (
            <p className="flex flex-wrap items-center gap-x-1 text-14 text-muted-foreground">
              No Bots to add yet.
              <Link className={cn("inline-flex items-center rounded-md font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11 max-md:px-1")} data-testid="new-room-make-bot" onClick={props.onDone} to="/bots/new">
                Make one
              </Link>
            </p>
          ) : (
            <div className="grid grid-cols-4 gap-x-2 gap-y-3 max-sm:grid-cols-3" role="group">
              {bots.map((bot) => {
                const on = picked.includes(bot.slug);
                const atMax = !on && picked.length >= maxBots;
                return (
                  <button
                    aria-pressed={on}
                    className="press group/face flex min-w-0 flex-col items-center gap-1.5 rounded-xl py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                    data-slug={bot.slug}
                    data-testid="new-room-bot"
                    disabled={bot.codex || atMax}
                    key={bot.slug}
                    onClick={() => toggle(bot.slug)}
                    style={bot.avatar.color ? ({ "--bot": bot.avatar.color } as CSSProperties) : undefined}
                    title={bot.codex ? "Runs on Codex. Group chats take Claude Bots for now." : bot.name}
                    type="button"
                  >
                    <span
                      className={cn(
                        "relative grid size-13 place-items-center rounded-full transition-shadow duration-(--duration-color) ease-out",
                        on ? "shadow-[0_0_0_2px_var(--popover),0_0_0_4px_var(--bot,var(--strong))]" : "group-hover/face:shadow-[0_0_0_2px_var(--popover),0_0_0_4px_var(--border)]",
                      )}
                      data-testid="new-room-pick"
                    >
                      <BotAvatar color={bot.avatar.color} shape={bot.avatar.shape} size={44} />
                      {/* Picked: a check on the face (its scale and fade from the shell's enter timing; reduced motion: no scale). */}
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute -end-0.5 -bottom-0.5 grid size-5 place-items-center rounded-full bg-strong text-canvas shadow-[0_0_0_2px_var(--popover)] transition-[opacity,scale] duration-(--duration-enter) ease-(--ease-out) motion-reduce:transition-opacity",
                          on ? "scale-100 opacity-100" : "scale-50 opacity-0",
                        )}
                        data-testid="new-room-picked-mark"
                      >
                        <CheckIcon className="size-3" strokeWidth={3} />
                      </span>
                    </span>
                    <span className={cn("line-clamp-2 max-w-full text-center text-12.5 leading-tight text-balance [overflow-wrap:anywhere]", on ? "font-medium text-strong" : "text-muted-foreground")} dir="auto">
                      {bot.name}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </fieldset>
        <div className="grid gap-1.5">
          {leadName !== null && picked.length >= MIN_ROOM_BOTS ? (
            <p className="text-13.5 text-muted-foreground" data-testid="new-room-lead">
              {leadName} answers unless you @mention someone.
            </p>
          ) : null}
          <p className="text-13.5 text-muted-foreground">{GROUP_CHAT_USAGE_LINE}</p>
          <button
            aria-expanded={usage}
            // A finger's 44px on a phone (it was 58x20 at 390).
            className="flex w-fit items-center gap-1 text-13.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11 pointer-coarse:min-h-11"
            data-testid="new-room-usage"
            onClick={() => setUsage((value) => !value)}
            type="button"
          >
            Usage
            <ChevronRightIcon className={cn("size-3.5 transition-transform duration-(--duration-color) ease-out motion-reduce:transition-none", usage && "rotate-90")} />
          </button>
          {usage ? (
            <label className="enter-fade grid gap-1.5 pt-1 text-13.5 text-muted-foreground">
              Daily budget, in thousands of tokens
              <Input className={cn(PHONE_INPUT, "max-w-40")} data-testid="new-room-budget" inputMode="numeric" onChange={(event) => setBudget(event.currentTarget.value)} value={budget} />
              <span className="text-12.5">At the budget the group chat pauses until tomorrow, or until you raise it.</span>
            </label>
          ) : null}
        </div>
        {/* Why Create is off, once there are Bots to pick (said quietly; it changes as you pick). */}
        {blocker !== null && bots.length > 0 ? (
          <p aria-live="polite" className="text-13.5 text-muted-foreground" data-testid="new-room-why">
            {blocker}
          </p>
        ) : null}
        {error ? (
          <p className="text-13 text-destructive-foreground" data-testid="new-room-error" role="alert">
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
