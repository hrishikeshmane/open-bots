/**
 * A template Bot's update to its template's newer version (bot-kit bots/templateUpdate.ts), in its
 * panel's Details tab: one quiet line, "A newer version of this Bot's template is available", with
 * Review. Review says, part by part (who it is, its rules, each routine's prompt), what changes,
 * with the text before and after. Parts the owner wrote themselves are unticked: kept unless they
 * tick them. Update saves through the edit form's own path (saveBot: bot.json, the persona files,
 * the routines' prompts, then the state, and the Bot's sessions restart so its next turn reads
 * it). Never by itself. The toast that says it's done has Undo, and so has the line for a week
 * after, while what the update wrote is still there.
 *
 * Computer only: a phone's token can't save a Bot's instructions, so a phone shows nothing here.
 */
import { useAtomValue } from "@effect/atom-react";
import {
  defaultTemplateParts,
  driftedFiles,
  planTemplateUndo,
  planTemplateUpdate,
  TEMPLATE_UPDATE_COPY,
  templateUpdateOffer,
  type TemplatePartChange,
  type TemplatePartKey,
  type TemplateUpdateOffer,
  type TemplateUpdatePlan,
} from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ChevronRightIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { t3 } from "../../connection/client";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { modelOf, saveBot, useBotRecord } from "../../lib/bots";
import { runCommand } from "../../lib/commands";
import { errorSentence } from "../../lib/errorSentence";
import { toast } from "../../lib/toast";
import { useBotProviderChoices } from "../bots/providers";
import { PHONE_DIALOG, PHONE_HIT, PHONE_TAP } from "../connection/ui";

type Available = Extract<TemplateUpdateOffer, { kind: "available" }>;

/** How long after an update its line keeps Undo (the toast has it too, for its few seconds). */
export const UNDO_LINE_MS = 7 * 24 * 60 * 60_000;

export const TEMPLATE_REVIEW_COPY = {
  title: "Update to the newer version?",
  description: "Pick what to update. Anything you changed yourself stays as it is unless you tick it.",
  edited: "You changed this. Kept unless you tick it.",
  keptRedLine: "Its red line stays: the new version keeps it.",
  show: "See the change",
  before: "Now",
  after: "Newer version",
  undoNote: "You can undo this afterwards.",
  update: "Update",
  cancel: "Cancel",
  updated: "Updated to the newer version",
  undone: "Back to how it was",
  updatedLine: "Updated to the newer version of its template",
  undo: "Undo",
  /** A persona file edited in the Bot's folder, not in OpenBots: an update would write over it. */
  drifted: (files: ReadonlyArray<string>) =>
    `${files.join(", ")} ${files.length === 1 ? "was" : "were"} edited outside OpenBots, and updating would write over ${files.length === 1 ? "it" : "them"}. Copy anything you want to keep into Instructions and save there, then update.`,
} as const;

/** The persona files a save rewrites (the edit page's folder check reads the same ones). */
const PERSONA_FILES_ON_DISK = ["AGENTS.md", "SOUL.md", "IDENTITY.md", "CLAUDE.md"] as const;

/** What the panel needs: the offer, the last update's Undo, and the two actions. */
function useTemplateUpdate(slug: string) {
  const { directory, record } = useBotRecord(slug);
  const routinesState = useAtomValue(t3.routines.listAtom(directory.environmentId));
  const providers = useBotProviderChoices(directory.environmentId);
  const projectId = record?.project?.id ?? null;
  const routines = useMemo(
    () => (routinesState.status === "ready" ? routinesState.routines.filter((routine) => routine.projectId === projectId).map(({ id, title, prompt }) => ({ id, title, prompt })) : null),
    [routinesState, projectId],
  );
  const spec = record?.spec ?? null;
  const state = record?.state ?? null;
  const model = record === null ? null : modelOf(record);
  const driver = model === null ? null : providers.driverOf(model.instanceId);
  // Until the routines are listed, nothing is offered: a routine would read as missing.
  const offer: TemplateUpdateOffer = useMemo(() => (routines === null ? { kind: "none", reason: "current" } : templateUpdateOffer({ spec, state, routines })), [spec, state, routines]);
  const undo = useMemo(
    () => (spec === null || state === null || routines === null || model === null ? null : planTemplateUndo({ spec, state, routines, model, driver })),
    [spec, state, routines, model, driver],
  );
  // The toast's Undo is tapped after the save: it reads the Bot as it is then, never this render's.
  const latest = useRef({ record, directory, offer, undo, spec, state, model, driver });
  latest.current = { record, directory, offer, undo, spec, state, model, driver };
  /** Persona files on disk that differ from what OpenBots wrote (read when the review opens), or null while reading. */
  const readDrift = async (): Promise<ReadonlyArray<string>> => {
    const { record: current, directory: dir } = latest.current;
    const generated = current?.state?.generated;
    if (current?.project == null || dir.environmentId === null || generated === undefined) return [];
    const environmentId = dir.environmentId;
    const workspaceRoot = current.project.workspaceRoot;
    const results = await Promise.all(PERSONA_FILES_ON_DISK.map((path) => runCommand(t3.files.read, { environmentId, workspaceRoot, path })));
    return driftedFiles(Object.fromEntries(PERSONA_FILES_ON_DISK.map((path, index) => [path, results[index]?.ok ? results[index].value.contents : null])), generated);
  };
  const save = async (plan: TemplateUpdatePlan): Promise<string | null> => {
    const { record: current, directory: dir } = latest.current;
    const control = launcherControlClient();
    if (current === null || dir.environmentId === null || control === null) return "OpenBots isn't connected right now. Try again in a moment.";
    const result = await saveBot({ environmentId: dir.environmentId, control, record: current, plan: plan.edit, routinePrompts: plan.routinePrompts, withState: plan.withState });
    return result.ok ? null : result.error;
  };
  // One Undo at a time: a second tap while one saves does nothing.
  const undoing = useRef(false);
  const undoLast = async () => {
    if (undoing.current) return;
    undoing.current = true;
    try {
      await undoOnce();
    } finally {
      undoing.current = false;
    }
  };
  const undoOnce = async () => {
    const last = latest.current.undo;
    if (last?.kind !== "available") {
      toast({ type: "error", title: "Couldn't undo it", description: "It changed since the update, so it was left as it is." });
      return;
    }
    // A persona file edited in the folder since: Undo would write over it too.
    const drifted = await readDrift();
    if (drifted.length > 0) {
      toast({ type: "error", title: "Couldn't undo it", description: TEMPLATE_REVIEW_COPY.drifted(drifted).replace("updating", "undoing").replace(", then update.", ", then undo.") });
      return;
    }
    const error = await save(last);
    toast(error === null ? { type: "success", title: TEMPLATE_REVIEW_COPY.undone } : { type: "error", title: "Couldn't undo it", description: error });
  };
  const apply = async (chosen: ReadonlySet<TemplatePartKey>): Promise<string | null> => {
    const now = latest.current;
    if (now.offer.kind !== "available" || now.spec === null || now.state === null || now.model === null) return "This Bot changed since the review opened. Close it and try again.";
    let plan: TemplateUpdatePlan;
    try {
      // Throws, before anything is written, when the update couldn't keep its Undo.
      plan = planTemplateUpdate({ spec: now.spec, state: now.state, offer: now.offer, chosen, model: now.model, driver: now.driver, now: new Date().toISOString() });
    } catch (cause) {
      return errorSentence(cause);
    }
    const error = await save(plan);
    if (error === null) toast({ type: "success", title: TEMPLATE_REVIEW_COPY.updated, actionProps: { children: TEMPLATE_REVIEW_COPY.undo, onClick: () => void undoLast() } });
    return error;
  };
  return { offer, undo, apply, undoLast, readDrift };
}

/** The Details tab's line: the offer with Review, or for a week after an update, Undo. Nothing otherwise. */
export function TemplateUpdateLine(props: { readonly slug: string }) {
  const phone = useIsPhoneCredential();
  return phone ? null : <TemplateUpdateLineFor slug={props.slug} />;
}

function TemplateUpdateLineFor(props: { readonly slug: string }) {
  const { offer, undo, apply, undoLast, readDrift } = useTemplateUpdate(props.slug);
  const [open, setOpen] = useState(false);
  // Each opening starts from the ticks the parts have now (a part edited since reads as the owner's).
  const [openings, setOpenings] = useState(0);
  const [drifted, setDrifted] = useState<ReadonlyArray<string> | null>(null);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setDrifted(null);
    void readDrift().then((files) => {
      if (!cancelled) setDrifted(files);
    });
    return () => {
      cancelled = true;
    };
    // Read once per opening: the files on disk now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const recentUndo = undo?.kind === "available" && Date.now() - Date.parse(undo.at) < UNDO_LINE_MS;
  if (offer.kind === "available") {
    return (
      <>
        <TemplateUpdateLineView
          onAction={() => {
            setOpenings((count) => count + 1);
            setOpen(true);
          }}
          variant="offer"
        />
        <TemplateReviewDialog apply={apply} drifted={drifted} key={openings} offer={offer} onOpenChange={setOpen} open={open} />
      </>
    );
  }
  return recentUndo ? <TemplateUpdateLineView onAction={() => void undoLast()} variant="undo" /> : null;
}

/** The line itself: muted words and one quiet button. */
export function TemplateUpdateLineView(props: { readonly variant: "offer" | "undo"; readonly onAction: () => void }) {
  const offer = props.variant === "offer";
  return (
    <div className="flex min-h-8 items-center gap-2 ps-1 text-[13px] text-muted-foreground max-md:text-[15px]" data-testid={offer ? "template-update-line" : "template-update-undo-line"}>
      <span className="min-w-0 flex-1">{offer ? TEMPLATE_UPDATE_COPY.line : TEMPLATE_REVIEW_COPY.updatedLine}</span>
      <Button className={cn("shrink-0", PHONE_TAP)} data-testid={offer ? "template-update-review" : "template-update-undo"} onClick={props.onAction} size="compact" type="button" variant="ghost">
        {offer ? TEMPLATE_UPDATE_COPY.review : TEMPLATE_REVIEW_COPY.undo}
      </Button>
    </div>
  );
}

/** Review: every part that changes, ticked unless the owner wrote it; Update saves the ticked ones. */
export function TemplateReviewDialog(props: {
  readonly offer: Available;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly apply: (chosen: ReadonlySet<TemplatePartKey>) => Promise<string | null>;
  /** Persona files edited outside OpenBots (Update waits until they are saved from Instructions), or null while they are read. */
  readonly drifted: ReadonlyArray<string> | null;
}) {
  const { offer } = props;
  const blocked = props.drifted !== null && props.drifted.length > 0;
  const [chosen, setChosen] = useState<ReadonlySet<TemplatePartKey>>(() => defaultTemplateParts(offer));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = (key: TemplatePartKey, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const update = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const failed = await props.apply(chosen);
      if (failed === null) props.onOpenChange(false);
      else setError(failed);
    } catch (cause) {
      setError(errorSentence(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup className={PHONE_DIALOG} data-testid="template-review">
        <DialogHeader>
          <DialogTitle className="text-lg">{TEMPLATE_REVIEW_COPY.title}</DialogTitle>
          <DialogDescription>{TEMPLATE_REVIEW_COPY.description}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ul className="grid gap-3">
            {offer.parts.map((part) => (
              <TemplatePartRow checked={chosen.has(part.key)} key={part.key} onCheckedChange={(on) => toggle(part.key, on)} part={part} />
            ))}
          </ul>
          {blocked ? (
            <p className="pt-3 text-[13px] text-warning-foreground" data-testid="template-review-drifted" role="status">
              {TEMPLATE_REVIEW_COPY.drifted(props.drifted!)}
            </p>
          ) : null}
          {error === null ? null : (
            <p className="pt-3 text-[13px] text-error-foreground" data-testid="template-review-error" role="alert">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <span className="me-auto self-center text-[12px] text-muted-foreground max-sm:hidden">{TEMPLATE_REVIEW_COPY.undoNote}</span>
          <Button className={PHONE_TAP} onClick={() => props.onOpenChange(false)} type="button" variant="ghost">
            {TEMPLATE_REVIEW_COPY.cancel}
          </Button>
          <Button className={PHONE_TAP} data-testid="template-review-update" disabled={busy || props.drifted === null || blocked} onClick={() => void update()} type="button">
            {busy ? <Spinner className="size-4" /> : null}
            {TEMPLATE_REVIEW_COPY.update}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function TemplatePartRow(props: { readonly part: TemplatePartChange; readonly checked: boolean; readonly onCheckedChange: (checked: boolean) => void }) {
  const { part } = props;
  const id = `template-part-${part.key.replace(/[^a-z0-9-]/gi, "-")}`;
  return (
    <li className="grid gap-1.5 rounded-group border border-group-border bg-group px-3.5 py-3" data-edited={part.edited ? "" : undefined} data-part={part.key} data-testid="template-part">
      <div className="flex items-start gap-3">
        <Checkbox checked={props.checked} className={cn("mt-0.5", PHONE_HIT)} data-testid="template-part-check" id={id} onCheckedChange={(checked) => props.onCheckedChange(checked === true)} />
        <label className="grid min-w-0 flex-1 gap-0.5" htmlFor={id}>
          <span className="text-[14px] text-foreground max-md:text-[15px]">{part.label}</span>
          {part.edited ? <span className="text-[12.5px] text-muted-foreground max-md:text-[14px]">{TEMPLATE_REVIEW_COPY.edited}</span> : null}
          {part.keptRedLines.length > 0 ? <span className="text-[12.5px] text-muted-foreground max-md:text-[14px]">{TEMPLATE_REVIEW_COPY.keptRedLine}</span> : null}
        </label>
      </div>
      <Collapsible>
        <CollapsibleTrigger
          className="ms-7.5 flex min-h-7 items-center gap-1 rounded-md px-1 text-[12.5px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 max-md:text-[14px] [&[data-panel-open]>svg]:rotate-90"
          data-testid="template-part-show"
        >
          {TEMPLATE_REVIEW_COPY.show}
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 transition-transform duration-(--duration-press) ease-(--ease-out) motion-reduce:transition-none rtl:-scale-x-100" />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="ms-7.5 grid gap-2 pt-1.5">
            <PartText label={TEMPLATE_REVIEW_COPY.before} testId="template-part-before" text={part.before} />
            <PartText label={TEMPLATE_REVIEW_COPY.after} testId="template-part-after" text={part.after} />
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </li>
  );
}

function PartText(props: { readonly label: string; readonly text: string; readonly testId: string }) {
  return (
    <div className="grid gap-1">
      <span className="text-[12px] font-medium text-muted-foreground">{props.label}</span>
      <pre className="max-h-48 overflow-auto rounded-md bg-pill px-2.5 py-2 font-sans text-[12.5px] leading-relaxed whitespace-pre-wrap text-text max-md:text-[14px]" data-testid={props.testId}>
        {props.text.trim()}
      </pre>
    </div>
  );
}
