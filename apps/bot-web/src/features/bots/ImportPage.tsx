/**
 * `/bots/import`: one pipeline for a dropped file, a chosen file or a paste:
 * strict decode (`decodeForeignBotSpec`) → integrity → lint → preview → install as a copy.
 * The preview shows the persona exactly as the agent will get it (no Markdown rendering, hidden
 * characters as visible chips), the routines (created paused), the apps it asks for (nothing is
 * granted) and every lint finding. A file with dangerous findings needs an explicit "I've read
 * these" before it can be installed.
 */
import {
  botsNamed,
  byRisk,
  hiddenLabel,
  IMPORT_ACCEPT,
  LEGACY_SHARE_EXTENSION,
  lintSummary,
  MAX_OPENBOT_BYTES,
  parseImport,
  PlanError,
  planImport,
  planRoutines,
  revealSegments,
  sectionsInUse,
  shareFileKind,
  stripHiddenChars,
  type LintFinding,
  type ParsedImport,
} from "@open-bots/bot-kit/bots";
import { SECTION_MAX } from "@open-bots/bot-kit/domain";
import { modelCostHints } from "@open-bots/bot-kit/prefs";
import { Alert, AlertDescription, AlertTitle } from "@open-bots/bot-ui/components/alert";
import { Button } from "@open-bots/bot-ui/components/button";
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { Input } from "@open-bots/bot-ui/components/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { Textarea } from "@open-bots/bot-ui/components/textarea";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { ModelRef } from "@open-bots/t3-adapter";
import { useNavigate } from "@tanstack/react-router";
import * as Result from "effect/Result";
import { FileUpIcon, InfoIcon, OctagonAlertIcon, ShieldCheckIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { formatChord } from "../../app/shell/shortcuts";
import { CREATED_WITH } from "../../app/version";
import { launcherControlClient } from "../../connection/control";
import { PHONE_HIT, PHONE_INPUT, PHONE_SELECT, PHONE_TAP } from "../connection/ui";
import { BotAvatar } from "./Avatar";
import { Field, FormSection } from "./BotForm";
import { createBot, useBotDirectory } from "../../lib/bots";
import { ActionBar, ChordHint, ConnectorList, DirectoryGate, isSubmitChord, RoutineList, sameNameHint } from "./parts";
import { sameModel, useBotProviderChoices } from "./providers";

export function ImportPage() {
  const directory = useBotDirectory();
  const [text, setText] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const parsed = useMemo(() => (text === null ? null : parseImport(text)), [text]);
  const load = (contents: string, from: string) => {
    setText(contents);
    setSource(from);
  };
  const reset = () => {
    setText(null);
    setSource(null);
  };
  return (
    <>
      <PageHeader
        actions={
          parsed ? (
            <Button className={PHONE_TAP} data-testid="import-reset" onClick={reset} size="sm" variant="ghost">
              <XIcon /> Another file
            </Button>
          ) : null
        }
        noDetailsToggle
        subtitle={source ?? undefined}
        title="Import Bot"
      />
      <PageBody className="max-w-3xl">
        <DirectoryGate directory={directory}>
          {parsed === null ? (
            <ImportInput onLoad={load} />
          ) : Result.isFailure(parsed) ? (
            <ImportError failure={parsed.failure} onReset={reset} />
          ) : (
            <ImportPreview key={parsed.success.integrity} parsed={parsed.success} source={source} />
          )}
        </DirectoryGate>
      </PageBody>
    </>
  );
}

function ImportInput(props: { readonly onLoad: (text: string, source: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [paste, setPaste] = useState("");
  const [tooLarge, setTooLarge] = useState(false);
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_OPENBOT_BYTES) {
      setTooLarge(true);
      return;
    }
    props.onLoad(await file.text(), file.name);
  };
  // A paste anywhere on the page (outside the box) imports too.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT")) return;
      const contents = event.clipboardData?.getData("text") ?? "";
      if (contents.trim().startsWith("{")) {
        event.preventDefault();
        props.onLoad(contents, "Pasted");
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [props]);
  return (
    <div className="grid gap-4" data-testid="import-input">
      <div
        className={cn(
          "grid place-items-center gap-3 rounded-2xl border border-dashed px-6 py-12 text-center transition-colors",
          dragging ? "border-strong/40 bg-row-hover" : "border-border bg-surface",
        )}
        data-testid="import-drop"
        onDragLeave={() => setDragging(false)}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void readFile(event.dataTransfer.files[0]);
        }}
      >
        <span className="grid size-11 place-items-center rounded-xl bg-control text-muted-foreground">
          <FileUpIcon className="size-5" />
        </span>
        <div>
          <div className="text-[15px] font-semibold text-strong">Drop an .openbots.json here</div>
          <div className="text-[13px] text-muted-foreground">
            or an older .openbot.json, or a bot.json. You'll see everything in it before anything is created.
          </div>
        </div>
        <Button autoFocus className={PHONE_TAP} data-testid="import-choose" onClick={() => fileRef.current?.click()} size="sm" type="button" variant="outline">
          Choose file…
        </Button>
        <input accept={IMPORT_ACCEPT} className="hidden" data-testid="import-file" onChange={(event) => void readFile(event.currentTarget.files?.[0])} ref={fileRef} type="file" />
        {tooLarge ? <p className="text-[13px] text-destructive-foreground">That file is larger than 2 MiB.</p> : null}
      </div>
      <Field hint={`Or paste the JSON (${formatChord("mod+v")} anywhere on this page works too).`} label="Paste">
        {(id) => (
          <Textarea
            // The Textarea's own size (16px on phones) keeps iOS from zooming in; a smaller one here won (B2).
            className="font-mono"
            data-testid="import-paste"
            id={id}
            onChange={(event) => setPaste(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (isSubmitChord(event) && paste.trim() !== "") {
                event.preventDefault();
                props.onLoad(paste, "Pasted");
              }
            }}
            placeholder='{ "openbot": 1, "spec": { … } }'
            rows={4}
            value={paste}
          />
        )}
      </Field>
      <div className="flex justify-end">
        <Button className={PHONE_TAP} data-testid="import-preview" disabled={paste.trim() === ""} onClick={() => props.onLoad(paste, "Pasted")} type="button">
          Preview <ChordHint chord="mod+enter" className="border-primary-foreground/20 bg-primary-foreground/12 text-primary-foreground" />
        </Button>
      </div>
    </div>
  );
}

function ImportError(props: { readonly failure: { readonly reason: string; readonly message: string; readonly issues: ReadonlyArray<{ readonly path: ReadonlyArray<string | number>; readonly message: string }> }; readonly onReset: () => void }) {
  return (
    <div className="grid gap-4" data-testid="import-error">
      <Alert variant="error">
        <OctagonAlertIcon />
        <AlertTitle>{props.failure.reason === "tampered" ? "This file was changed after export" : props.failure.reason === "newer-version" ? "Made with a newer OpenBots" : "This file can't be imported"}</AlertTitle>
        <AlertDescription>{props.failure.message}</AlertDescription>
      </Alert>
      {props.failure.issues.length > 0 ? (
        <FormSection title={`${props.failure.issues.length} problem${props.failure.issues.length === 1 ? "" : "s"}`}>
          <ul className="grid gap-1.5 font-mono text-[12px]" data-testid="import-issues">
            {props.failure.issues.slice(0, 50).map((issue, index) => (
              <li key={index}>
                <span className="text-strong">{issue.path.length === 0 ? "(root)" : issue.path.join(".")}</span>
                <span className="text-muted-foreground"> · {issue.message}</span>
              </li>
            ))}
          </ul>
        </FormSection>
      ) : null}
      <div>
        <Button className={PHONE_TAP} onClick={props.onReset} type="button" variant="outline">
          Try another file
        </Button>
      </div>
    </div>
  );
}

/** Text as the file has it; invisible characters become visible chips, struck out: the install removes them. */
function Revealed(props: { readonly text: string; readonly testId?: string }) {
  const segments = useMemo(() => revealSegments(props.text), [props.text]);
  if (props.text.trim() === "") return <p className="text-[13px] text-faint">Empty.</p>;
  return (
    <pre className="max-h-72 overflow-auto rounded-lg bg-control p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-words text-text" data-testid={props.testId}>
      {segments.map((segment, index) =>
        "text" in segment ? (
          segment.text
        ) : (
          <mark
            className="mx-px rounded bg-warning-surface px-1 text-[10.5px] font-semibold text-warning-foreground line-through decoration-1"
            data-hidden-char=""
            key={index}
            title={`${segment.hidden.name}: removed on install`}
          >
            {hiddenLabel(segment)}
          </mark>
        ),
      )}
    </pre>
  );
}

function Findings(props: { readonly findings: ReadonlyArray<LintFinding> }) {
  return (
    <ul className="grid gap-2" data-testid="lint-findings">
      {props.findings.map((finding, index) => (
        <li className="grid grid-cols-[16px_minmax(0,1fr)] gap-2.5 text-[13px] max-md:text-[15px]" data-severity={finding.severity} key={index}>
          {finding.severity === "danger" ? <OctagonAlertIcon className="mt-0.5 size-4 text-destructive" /> : <TriangleAlertIcon className="mt-0.5 size-4 text-warning" />}
          <div className="min-w-0">
            <div>
              <code className="font-mono text-[11.5px] text-muted-foreground">{finding.path}</code> <span className="text-text">{finding.message}</span>
            </div>
            {finding.excerpt ? (
              <div className={cn("mt-0.5 font-mono text-[11.5px] text-muted-foreground", finding.severity === "danger" ? "line-clamp-2 break-all" : "truncate")}>{finding.excerpt}</div>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function ImportPreview(props: { readonly parsed: ParsedImport; readonly source: string | null }) {
  const { parsed } = props;
  // A share file exported before the OpenBots name: it imports the same way, the name just says so.
  const legacyFile = props.source !== null && shareFileKind(props.source) === "legacy-share";
  const spec = parsed.spec;
  const navigate = useNavigate();
  const directory = useBotDirectory();
  const providers = useBotProviderChoices(directory.environmentId);
  const [name, setName] = useState(spec.name);
  const [model, setModel] = useState<ModelRef | null>(providers.defaultModel);
  useEffect(() => {
    if (model === null && providers.defaultModel) setModel(providers.defaultModel);
  }, [providers.defaultModel, model]);
  const [section, setSection] = useState("");
  const [pinned, setPinned] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const summary = lintSummary(parsed.lint);
  const routines = planRoutines(spec.starterRoutines).create;
  const known = new Set(providers.choices.map((choice) => choice.driver));
  const unknownDrivers = spec.providers.filter((hint) => !known.has(hint.driver)).map((hint) => hint.driver);
  // Names lose their invisible characters on install: "Install as" (or the file's name) must keep something visible.
  const visibleName = stripHiddenChars(name).trim() !== "" || stripHiddenChars(spec.name).trim() !== "";
  const blocked = (summary.danger > 0 && !acknowledged) || model === null || busy || !visibleName;

  const install = async () => {
    const control = launcherControlClient();
    if (blocked || model === null || directory.environmentId === null || directory.root === null || control === null) return;
    setBusy(true);
    setError(null);
    try {
      const plan = planImport({
        parsed,
        overrides: { name, model, section, pinned, tag: "" },
        context: { root: directory.root, taken: directory.taken, now: new Date().toISOString(), createdWith: CREATED_WITH, driver: providers.driverOf(model.instanceId) },
      });
      const result = await createBot({ environmentId: directory.environmentId, control, plan });
      if (result.ok) void navigate({ to: `/bots/${result.value.slug}` });
      else setError(result.error);
    } catch (cause) {
      setError(cause instanceof PlanError ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="grid gap-6"
      data-testid="import-preview-view"
      onKeyDown={(event) => {
        if (isSubmitChord(event)) {
          event.preventDefault();
          void install();
        }
      }}
    >
      <div className="flex items-start gap-4 rounded-xl border border-border-soft bg-surface p-4 shadow-card">
        <BotAvatar color={spec.avatar.color} shape={spec.avatar.shape} size={52} />
        <div className="grid min-w-0 flex-1 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[16px] font-semibold text-strong" data-testid="import-name">
              {spec.name}
            </span>
            {spec.label ? (
              <span className="rounded-md bg-control px-1.5 py-px text-xs font-medium text-muted-foreground" data-testid="import-role" title="Role: installed with the Bot">
                {spec.label}
              </span>
            ) : null}
            <span className="rounded-md bg-control px-1.5 py-px text-[11px] font-medium text-muted-foreground">Imported</span>
          </div>
          <p className="text-[13px] text-muted-foreground">{spec.description || "No description."}</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11.5px] text-faint">
            <span>
              {spec.id}@{spec.version}
            </span>
            {spec.author ? <span>by {spec.author.name}</span> : null}
            <span>{spec.provenance.createdWith}</span>
            <span className="inline-flex items-center gap-1 text-muted-foreground" data-testid="import-pinned" title={parsed.integrity}>
              {parsed.pinned ? <ShieldCheckIcon className="size-3 text-success" /> : <InfoIcon className="size-3" />}
              {parsed.pinned ? "integrity checked" : "unpinned (no digest)"}
            </span>
            {legacyFile ? (
              <span data-testid="import-legacy-file" title="Exported before the OpenBots name. It imports the same way; new exports end in .openbots.json.">
                {LEGACY_SHARE_EXTENSION} (older name)
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {summary.danger + summary.warning > 0 ? (
        <FormSection
          aside={
            <span data-testid="lint-summary">
              {summary.danger > 0 ? `${summary.danger} dangerous` : ""}
              {summary.danger > 0 && summary.warning > 0 ? " · " : ""}
              {summary.warning > 0 ? `${summary.warning} to check` : ""}
            </span>
          }
          title="Review"
        >
          <Findings findings={byRisk(parsed.lint)} />
          {summary.danger > 0 ? (
            <label className="flex items-start gap-2.5 text-[13px] max-md:min-h-11 max-md:text-[15px]">
              <Checkbox checked={acknowledged} className={cn("mt-0.5", PHONE_HIT)} data-testid="import-acknowledge" onCheckedChange={(checked) => setAcknowledged(checked === true)} />
              <span className="text-text">
                I've read these. Install it anyway (it starts with nothing connected and every routine paused
                {parsed.hidden.length > 0 ? "; hidden characters are removed" : ""}).
              </span>
            </label>
          ) : null}
        </FormSection>
      ) : (
        <div className="flex items-center gap-2 px-1 text-[13px] text-muted-foreground" data-testid="lint-clean">
          <ShieldCheckIcon className="size-4 text-success" /> No hidden text, look-alike names or risky instructions found.
        </div>
      )}

      {parsed.hidden.length > 0 ? (
        <FormSection aside={<span>always, before anything is written</span>} testId="import-hidden" title="Removed on install">
          <p className="text-[13px] text-text max-md:text-[15px]">
            {(() => {
              const count = parsed.hidden.reduce((sum, field) => sum + field.count, 0);
              return `${count} hidden character${count === 1 ? "" : "s"} (invisible tags, direction controls, zero-width spaces) are taken out, so the Bot only reads what you see here.`;
            })()}
          </p>
          <ul className="grid gap-1 font-mono text-[11.5px] max-md:text-[12.5px]" data-testid="import-hidden-list">
            {parsed.hidden.map((field) => (
              <li className="flex flex-wrap gap-x-2" key={field.path}>
                <span className="text-muted-foreground">{field.path}</span>
                <span className="break-all text-warning-foreground">{field.chips.join(" ")}</span>
              </li>
            ))}
          </ul>
        </FormSection>
      ) : null}

      {parsed.notices.length + unknownDrivers.length > 0 ? (
        <ul className="grid gap-1 px-1 text-[13px] text-muted-foreground" data-testid="import-notices">
          {[...parsed.notices, ...(unknownDrivers.length > 0 ? [`Suggests ${unknownDrivers.join(", ")}, which this server doesn't have; pick a provider below.`] : [])].map((notice) => (
            <li className="flex gap-2" key={notice}>
              <InfoIcon className="mt-0.5 size-3.5 shrink-0" /> {notice}
            </li>
          ))}
        </ul>
      ) : null}

      <FormSection aside={<span className="font-mono text-[11px] text-faint">read-only to the Bot</span>} title="Persona, as the Bot will read it">
        <PersonaPart file="AGENTS.md" title="Operating rules">
          <Revealed testId="import-rules" text={spec.persona.rules} />
        </PersonaPart>
        <PersonaPart file="SOUL.md" title="Soul">
          <Revealed testId="import-soul" text={spec.persona.soul} />
        </PersonaPart>
        {spec.persona.bootstrap ? (
          <PersonaPart file="BOOTSTRAP.md" title="First run">
            <Revealed text={spec.persona.bootstrap} />
          </PersonaPart>
        ) : null}
        {spec.persona.userTemplate ? (
          <PersonaPart file="USER.md" title="Questions about you">
            <Revealed text={spec.persona.userTemplate} />
          </PersonaPart>
        ) : null}
      </FormSection>

      <div className="grid gap-6 sm:grid-cols-2">
        <FormSection aside={<span>paused</span>} title="Routines">
          <RoutineList empty="No routines." routines={spec.starterRoutines.filter((routine) => routines.some((planned) => planned.key === routine.id))} />
        </FormSection>
        <FormSection aside={<span>nothing granted</span>} title="Asks for">
          <ConnectorList connectors={spec.requiredConnectors} note="Requests only. Nothing is connected or granted on import; you connect apps later and choose what each may do." />
        </FormSection>
      </div>

      <FormSection title="Install as">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field hint={sameNameHint(botsNamed(name, directory.records))} label="Name">
            {(id) => <Input className={PHONE_INPUT} data-testid="import-install-name" id={id} maxLength={80} onChange={(event) => setName(event.currentTarget.value)} value={name} />}
          </Field>
          <Field hint={sameModel(model, providers.defaultModel) && providers.defaultNote ? <span data-testid="bot-model-note">{providers.defaultNote}</span> : undefined} label="Runs on">
            {(id) => {
              const items = providers.choices.flatMap((choice) => {
                const hints = modelCostHints(choice.models, { proven: providers.proven });
                return choice.models.map((m) => {
                  const hint = hints.get(m.slug) ?? null;
                  return { value: `${choice.instanceId}\u0000${m.slug}`, label: `${choice.label} · ${m.name}${hint ? ` (${hint})` : ""}` };
                });
              });
              return (
                <Select
                  items={items}
                  onValueChange={(value: string | null) => {
                    const [instanceId, modelSlug] = (value ?? "").split("\u0000");
                    if (instanceId && modelSlug) setModel({ instanceId, model: modelSlug });
                  }}
                  value={model ? `${model.instanceId}\u0000${model.model}` : null}
                >
                  <SelectTrigger className={PHONE_SELECT} data-testid="import-model" id={id}>
                    <SelectValue placeholder="No provider" />
                  </SelectTrigger>
                  <SelectPopup>
                    {items.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              );
            }}
          </Field>
          <Field label="Section">
            {(id) => (
              <>
                <Input className={PHONE_INPUT} id={id} list={`${id}-sections`} maxLength={SECTION_MAX} onChange={(event) => setSection(event.currentTarget.value)} placeholder="None" value={section} />
                <datalist id={`${id}-sections`}>
                  {sectionsInUse(directory.records).map((value) => (
                    <option key={value} value={value} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <label className="flex items-center gap-3 self-end pb-1 text-[13px] max-md:min-h-11 max-md:text-[15px]">
            <Switch checked={pinned} className={PHONE_HIT} onCheckedChange={setPinned} />
            <span className="font-medium text-strong">Pinned</span>
          </label>
        </div>
        <p className="text-xs text-muted-foreground">
          Installed as a copy with its own folder and memory. It asks before it acts: every action that changes something waits for your approval.
        </p>
      </FormSection>

      <ActionBar
        error={error}
        start={
          summary.danger > 0 && !acknowledged ? (
            <span className="text-[13px] text-warning-foreground" data-testid="import-blocked">
              Tick “I've read these” in Review to install.
            </span>
          ) : null
        }
      >
        <Button className={PHONE_TAP} data-testid="import-install" disabled={blocked} onClick={() => void install()} type="button">
          {busy ? <Spinner className="size-4" /> : null}
          {busy ? "Installing…" : "Install Bot"}
          {busy ? null : <ChordHint chord="mod+enter" className="border-primary-foreground/20 bg-primary-foreground/12 text-primary-foreground" />}
        </Button>
      </ActionBar>
    </div>
  );
}

function PersonaPart(props: { readonly title: string; readonly file: string; readonly children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline gap-2">
        <span className="text-[13px] font-medium text-strong">{props.title}</span>
        <code className="ms-auto font-mono text-[11px] text-faint">{props.file}</code>
      </div>
      {props.children}
    </div>
  );
}
