/**
 * A Bot drafted from the owner's own description (New Bot › Describe, bot-kit describe.ts): the
 * same import pipeline and consent as a file (lint, hidden characters, routines paused, nothing
 * granted, `planImport`), shown as what the owner asked for: its name, what it does, its routines,
 * the apps it would like, what was guessed, and one Create. No ids, versions or file names: those
 * belong to a file someone else made (ImportPreview). A draft that fails a check says so plainly,
 * and a dangerous one still needs "I've read this" before it can be made.
 */
import { botsNamed, byRisk, DRAFT_NOTICE, lintSummary, planImport, planRoutines, stripHiddenChars, type DescribedDraft, type LintFinding } from "@open-bots/bot-kit/bots";
import { Alert, AlertDescription, AlertTitle } from "@open-bots/bot-ui/components/alert";
import { Button } from "@open-bots/bot-ui/components/button";
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { ModelRef } from "@open-bots/t3-adapter";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, InfoIcon, OctagonAlertIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { botPath } from "../../app/shell/selection";

import { CREATED_WITH } from "../../app/version";
import { launcherControlClient } from "../../connection/control";
import { createBot, useBotDirectory } from "../../lib/bots";
import { errorSentence } from "../../lib/errorSentence";
import { PHONE_HIT, PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { BotAvatar } from "./Avatar";
import { Field, FormSection } from "./BotForm";
import { RoomRefusalLink } from "./DeleteUnusedBotLink";
import { ActionBar, ChordHint, ConnectorList, isSubmitChord, Revealed, RoutineList, RunsOnField, sameNameHint } from "./parts";
import { useBotProviderChoices } from "./providers";
import { handNewBotTheTyping } from "./newBotChat";

export function DraftPreview(props: { readonly draft: DescribedDraft }) {
  const { parsed, notes } = props.draft;
  const spec = parsed.spec;
  const navigate = useNavigate();
  const directory = useBotDirectory();
  const providers = useBotProviderChoices(directory.environmentId);
  const [name, setName] = useState(spec.name);
  const [model, setModel] = useState<ModelRef | null>(providers.defaultModel);
  useEffect(() => {
    if (model === null && providers.defaultModel) setModel(providers.defaultModel);
  }, [providers.defaultModel, model]);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A refusal for room: its words get the link to a Bot to delete (./DeleteUnusedBotLink).
  const [refusal, setRefusal] = useState<string | null>(null);
  const summary = lintSummary(parsed.lint);
  const dangerous = summary.danger > 0;
  const routines = planRoutines(spec.starterRoutines).create;
  const hidden = parsed.hidden.reduce((sum, field) => sum + field.count, 0);
  // Names lose their invisible characters when it's made: the name must keep something visible.
  const visibleName = stripHiddenChars(name).trim() !== "" || stripHiddenChars(spec.name).trim() !== "";
  const blocked = (dangerous && !acknowledged) || model === null || busy || !visibleName;

  const create = async () => {
    const control = launcherControlClient();
    if (blocked || model === null || directory.environmentId === null || directory.root === null || control === null) return;
    setBusy(true);
    setError(null);
    setRefusal(null);
    try {
      const plan = planImport({
        parsed,
        overrides: { name, model, section: "", pinned: false, tag: "" },
        signer: null,
        context: { root: directory.root, taken: directory.taken, now: new Date().toISOString(), createdWith: CREATED_WITH, driver: providers.driverOf(model.instanceId) },
      });
      const result = await createBot({ environmentId: directory.environmentId, control, plan });
      if (!result.ok) {
        setError(result.error);
        setRefusal(result.code ?? null);
        return;
      }
      handNewBotTheTyping(directory.environmentId, result.value);
      void navigate({ to: botPath(result.value.slug), replace: true });
    } catch (cause) {
      setError(errorSentence(cause));
    } finally {
      setBusy(false);
    }
  };

  const said = [...notes, ...(hidden > 0 ? [`${hidden} invisible character${hidden === 1 ? " is" : "s are"} taken out when it's made.`] : [])];
  return (
    <div
      className="grid gap-6"
      data-draft=""
      data-testid="import-preview-view"
      onKeyDown={(event) => {
        if (isSubmitChord(event)) {
          event.preventDefault();
          void create();
        }
      }}
    >
      <Alert data-testid="draft-notice" variant="info">
        <InfoIcon />
        <AlertDescription>{DRAFT_NOTICE}</AlertDescription>
      </Alert>

      <div className="flex items-start gap-4 rounded-xl border border-border-soft bg-surface p-4 shadow-card" data-testid="import-bot-card">
        <BotAvatar color={spec.avatar.color} shape={spec.avatar.shape} size={52} />
        <div className="grid min-w-0 flex-1 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-16 font-semibold text-strong" data-testid="import-name">
              {spec.name}
            </span>
            {spec.label ? (
              <span className="rounded-md bg-control px-1.5 py-px text-xs font-medium text-muted-foreground" data-testid="import-role">
                {spec.label}
              </span>
            ) : null}
          </div>
          <p className="text-13 text-muted-foreground max-md:text-15">{spec.description || "No description."}</p>
        </div>
      </div>

      {summary.danger + summary.warning > 0 ? <DraftChecks acknowledged={acknowledged} dangerous={dangerous} findings={byRisk(parsed.lint)} onAcknowledge={setAcknowledged} /> : null}

      {said.length > 0 ? (
        <ul className="grid gap-1 px-1 text-13 text-muted-foreground max-md:text-15" data-testid="import-notices">
          {said.map((note) => (
            <li className="flex gap-2" key={note}>
              <InfoIcon className="mt-0.5 size-3.5 shrink-0" /> {note}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="grid gap-6 sm:grid-cols-2">
        <FormSection inset aside={<span>start paused</span>} title="Routines">
          <RoutineList empty="No routines." routines={spec.starterRoutines.filter((routine) => routines.some((planned) => planned.key === routine.id))} />
        </FormSection>
        <FormSection inset title="Apps it would like">
          <ConnectorList connectors={spec.requiredConnectors} note="Nothing is connected yet: you connect apps after it's made, and choose what each may do." />
        </FormSection>
      </div>

      <details className="group px-1" data-testid="draft-instructions">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-13 text-muted-foreground select-none hover:text-foreground touch:min-h-11 max-md:text-15 [&::-webkit-details-marker]:hidden">
          Its instructions
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 transition-transform duration-(--duration-press) ease-(--ease-out) group-open:rotate-90 motion-reduce:transition-none" />
        </summary>
        <div className="mt-3 grid gap-4">
          <Part title="Rules">
            <Revealed testId="import-rules" text={spec.persona.rules} />
          </Part>
          <Part title="Personality">
            <Revealed testId="import-soul" text={spec.persona.soul} />
          </Part>
          {spec.persona.userTemplate ? (
            <Part title="Questions about you">
              <Revealed text={spec.persona.userTemplate} />
            </Part>
          ) : null}
          <p className="text-xs text-muted-foreground">You can change them in its settings after it's made.</p>
        </div>
      </details>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field hint={sameNameHint(botsNamed(name, directory.records))} label="Name">
          {(id) => <Input className={PHONE_INPUT} data-testid="import-install-name" id={id} maxLength={80} onChange={(event) => setName(event.currentTarget.value)} value={name} />}
        </Field>
        <RunsOnField model={model} onChange={setModel} providers={providers} />
      </div>

      <ActionBar
        error={error}
        errorAction={refusal !== null ? <RoomRefusalLink code={refusal} /> : null}
        start={
          dangerous && !acknowledged ? (
            <span className="text-13 text-warning-foreground" data-testid="import-blocked">
              Tick “I've read this” above to create it.
            </span>
          ) : null
        }
      >
        <Button className={PHONE_TAP} data-testid="import-install" disabled={blocked} onClick={() => void create()} type="button">
          {busy ? <Spinner className="size-4" /> : null}
          {busy ? "Creating…" : "Create Bot"}
          {busy ? null : <ChordHint chord="mod+enter" className="border-primary-foreground/20 bg-primary-foreground/12 text-primary-foreground" />}
        </Button>
      </ActionBar>
    </div>
  );
}

function Part(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <span className="text-13 font-medium text-strong">{props.title}</span>
      {props.children}
    </div>
  );
}

/** What the checks found in the draft, in its own words (no field paths); a dangerous one needs a tick. */
function DraftChecks(props: { readonly findings: ReadonlyArray<LintFinding>; readonly dangerous: boolean; readonly acknowledged: boolean; readonly onAcknowledge: (value: boolean) => void }) {
  return (
    <Alert data-testid="draft-checks" variant={props.dangerous ? "error" : "warning"}>
      {props.dangerous ? <OctagonAlertIcon /> : <TriangleAlertIcon />}
      <AlertTitle>{props.dangerous ? "Something in this draft looks risky" : "Check this before you create it"}</AlertTitle>
      <AlertDescription>
        <ul className="grid gap-1.5" data-testid="lint-findings">
          {props.findings.map((finding, index) => (
            <li className="min-w-0" data-severity={finding.severity} key={index}>
              {finding.message}
              {finding.excerpt ? <span className={cn("mt-0.5 block font-mono text-11.5 text-muted-foreground", finding.severity === "danger" ? "line-clamp-2 break-all" : "truncate")}>{finding.excerpt}</span> : null}
            </li>
          ))}
        </ul>
        {props.dangerous ? (
          <label className="mt-3 flex items-start gap-2.5 text-13 text-foreground touch:min-h-11 max-md:text-15">
            <Checkbox checked={props.acknowledged} className={cn("mt-0.5", PHONE_HIT)} data-testid="import-acknowledge" onCheckedChange={(checked) => props.onAcknowledge(checked === true)} />
            <span>I've read this. Create it anyway: it starts with nothing connected and its routines paused.</span>
          </label>
        ) : (
          <p className="mt-2">Change the description and draft it again, or create it as it is.</p>
        )}
      </AlertDescription>
    </Alert>
  );
}
