/**
 * `/bots/import`: one pipeline for a dropped file, a chosen file or a paste:
 * strict decode (`decodeForeignBotSpec`) → integrity → lint → preview → install as a copy.
 * The preview shows the persona exactly as the agent will get it (no Markdown rendering, hidden
 * characters as visible chips), the routines (created paused), the apps it asks for (nothing is
 * granted), the knowledge files that install with it, who signed it (an SSH signature over the
 * spec, the claimed GitHub name checked against GitHub's public list of that account's signing
 * keys), or "Unsigned", and every lint finding. A file with dangerous findings needs an explicit
 * "I've read these" before it can be installed. A modal over the page that opened it (./TaskModal),
 * like every other Bot task.
 */
import {
  appName,
  botsNamed,
  byRisk,
  describeSchedule,
  convertMausbotTeam,
  DRAFT_NOTICE,
  MAUSBOT_FORMAT_NAMES,
  MAX_MAUSBOT_BYTES,
  mausbotFormatOf,
  teamApps,
  githubListsKey,
  githubSigningKeysUrl,
  installSigner,
  hiddenLabel,
  IMPORT_ACCEPT,
  LEGACY_SHARE_EXTENSION,
  lintSummary,
  MAX_OPENBOT_BYTES,
  parseImport,
  planImport,
  planRoutines,
  revealSegments,
  sectionsInUse,
  shareFileKind,
  stripHiddenChars,
  type GithubCheck,
  type ImportFailure,
  type LintFinding,
  type ParsedImport,
  type SignatureCheck,
  type TeamImport,
  type TeamProgress,
} from "@open-bots/bot-kit/bots";
import { SECTION_MAX } from "@open-bots/bot-kit/domain";
import { formatFileSize } from "@open-bots/bot-kit/files";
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
import { BanIcon, EyeIcon, FileUpIcon, InfoIcon, OctagonAlertIcon, ShieldCheckIcon, TriangleAlertIcon, UsersIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { formatChord, KEY_HINT_CLASS } from "../../app/shell/shortcuts";
import { CREATED_WITH } from "../../app/version";
import { launcherControlClient } from "../../connection/control";
import { PHONE_HIT, PHONE_INPUT, PHONE_SELECT, PHONE_TAP } from "../connection/ui";
import { BotAvatar } from "./Avatar";
import { Field, FormSection } from "./BotForm";
import { createBot, useBotDirectory } from "../../lib/bots";
import { ActionBar, ChordHint, ConnectorList, DirectoryGate, isSubmitChord, RoutineList, sameNameHint } from "./parts";
import { sameModel, useBotProviderChoices } from "./providers";
import { TaskModal } from "./TaskModal";
import { errorSentence } from "../../lib/errorSentence";

export function ImportPage() {
  const directory = useBotDirectory();
  const [text, setText] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  // A Mausbot or BotMRR team becomes one share file per member (bot-kit mausbot.ts); the rest is one
  // Bot. A team converts member by member outside render, giving the browser a frame between
  // members, with progress on screen; a file too big to review fails before any member is built.
  const [parsed, setParsed] = useState<Result.Result<{ readonly team: TeamImport | null; readonly items: ReadonlyArray<PreviewItem> }, ImportFailure> | null>(null);
  const [progress, setProgress] = useState<TeamProgress | null>(null);
  useEffect(() => {
    setParsed(null);
    setProgress(null);
    if (text === null) return;
    if (mausbotFormatOf(text) === null) {
      const one = parseImport(text);
      setParsed(Result.isFailure(one) ? Result.fail(one.failure) : Result.succeed({ team: null, items: [{ parsed: one.success, notes: [], lead: false }] }));
      return;
    }
    const controller = new AbortController();
    void convertMausbotTeam(text, new Date().toISOString(), {
      pause: () => new Promise((resolve) => setTimeout(resolve, 0)),
      onProgress: setProgress,
      signal: controller.signal,
    }).then((team) => {
      if (team === null || controller.signal.aborted) return;
      setProgress(null);
      setParsed(
        Result.isFailure(team)
          ? Result.fail(team.failure)
          : Result.succeed({ team: team.success, items: team.success.members.map((member) => ({ parsed: member.parsed, notes: member.notes, lead: member.lead })) }),
      );
    });
    return () => controller.abort();
  }, [text]);
  const load = (contents: string, from: string) => {
    setText(contents);
    setSource(from);
  };
  const reset = () => {
    setText(null);
    setSource(null);
  };
  const phone = useShell().mode === "phone";
  return (
    <TaskModal
      actions={
        parsed ? (
          <Button className={cn("text-muted-foreground hover:text-foreground", phone ? PHONE_TAP : "h-9 self-start rounded-full px-3 sm:h-9")} data-testid="import-reset" onClick={reset} size="sm" variant="ghost">
            <XIcon /> Another file
          </Button>
        ) : null
      }
      crumb={source ?? undefined}
      testId="import"
      title="Import Bot"
    >
      <DirectoryGate directory={directory}>
        {parsed === null && text !== null ? (
          <div className="flex items-center gap-2.5 px-1 text-[13px] text-muted-foreground max-md:text-[15px]" data-testid="import-converting">
            <Spinner className="size-4" />
            {progress === null ? "Reading the file…" : `Reading the team: ${progress.done} of ${progress.total} ${progress.total === 1 ? "Bot" : "Bots"}…`}
          </div>
        ) : parsed === null ? (
          <ImportInput onLoad={load} />
        ) : Result.isFailure(parsed) ? (
          <ImportError failure={parsed.failure} onReset={reset} />
        ) : (
          <ImportPreview items={parsed.success.items} key={parsed.success.team?.sourceIntegrity ?? parsed.success.items[0]!.parsed.integrity} source={source} team={parsed.success.team} />
        )}
      </DirectoryGate>
    </TaskModal>
  );
}

function ImportInput(props: { readonly onLoad: (text: string, source: string) => void }) {
  const phone = useShell().mode === "phone";
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [paste, setPaste] = useState("");
  const [tooLarge, setTooLarge] = useState(false);
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > Math.max(MAX_OPENBOT_BYTES, MAX_MAUSBOT_BYTES)) {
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
      if (contents.trim().startsWith("{") || mausbotFormatOf(contents) !== null) {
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
          <div className="text-[15px] font-medium text-strong">Drop a Bot file here</div>
          <div className="text-[13px] text-muted-foreground">
            An .openbots.json, a bot.json or a team file. You'll see what's in it before anything is made.
          </div>
        </div>
        {/* The keyboard starts here on a computer; a phone opens with nothing focused (no ring nobody asked for). */}
        <Button autoFocus={!phone} className={cn("rounded-full bg-control", PHONE_TAP)} data-testid="import-choose" onClick={() => fileRef.current?.click()} size="sm" type="button" variant="ghost">
          Choose file…
        </Button>
        <input accept={IMPORT_ACCEPT} className="hidden" data-testid="import-file" onChange={(event) => void readFile(event.currentTarget.files?.[0])} ref={fileRef} type="file" />
        {tooLarge ? <p className="text-[13px] text-destructive-foreground">That file is larger than {formatFileSize(Math.max(MAX_OPENBOT_BYTES, MAX_MAUSBOT_BYTES))}.</p> : null}
      </div>
      <Field
        hint={
          <>
            Or paste the JSON<span className={KEY_HINT_CLASS}> ({formatChord("mod+v")} anywhere on this page works too)</span>.
          </>
        }
        label="Paste"
      >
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
        <FormSection inset title={`${props.failure.issues.length} problem${props.failure.issues.length === 1 ? "" : "s"}`}>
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
        <Button className={cn(PHONE_TAP, "bg-control")} onClick={props.onReset} type="button" variant="ghost">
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

export interface PreviewItem {
  readonly parsed: ParsedImport;
  /** What a team importer couldn't carry over for this member. */
  readonly notes: ReadonlyArray<string>;
  readonly lead: boolean;
}

/**
 * The preview and install of one Bot or a team. `draft`: a Bot drafted from the owner's description
 * (New Bot › Describe, bot-kit describe.ts): the same pipeline and consent, said to be a draft.
 */
export function ImportPreview(props: { readonly items: ReadonlyArray<PreviewItem>; readonly team: TeamImport | null; readonly source: string | null; readonly draft?: boolean }) {
  const { team } = props;
  const [selected, setSelected] = useState(0);
  // A team installs only once every member was opened here: one click never installs a Bot the
  // owner hasn't seen.
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set([0]));
  const select = (index: number) => {
    setSelected(index);
    setSeen((current) => new Set(current).add(index));
  };
  const unseen = props.items.length - props.items.filter((_, index) => seen.has(index)).length;
  const item = props.items[selected] ?? props.items[0]!;
  const parsed = item.parsed;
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
  // A team's members land together, in a section named after it.
  const [section, setSection] = useState(team === null ? "" : team.name.slice(0, SECTION_MAX).trim());
  const [pinned, setPinned] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const summary = lintSummary(parsed.lint);
  const dangerous = props.items.some((entry) => lintSummary(entry.parsed.lint).danger > 0);
  const routines = planRoutines(spec.starterRoutines).create;
  const known = new Set(providers.choices.map((choice) => choice.driver));
  const unknownDrivers = spec.providers.filter((hint) => !known.has(hint.driver)).map((hint) => hint.driver);
  // Names lose their invisible characters on install: "Install as" (or the file's name) must keep something visible.
  const visibleName = team !== null || stripHiddenChars(name).trim() !== "" || stripHiddenChars(spec.name).trim() !== "";
  const blocked = (dangerous && !acknowledged) || unseen > 0 || model === null || busy || !visibleName;
  const github = useGithubCheck(parsed.signature);

  const install = async () => {
    const control = launcherControlClient();
    if (blocked || model === null || directory.environmentId === null || directory.root === null || control === null) return;
    setBusy(true);
    setError(null);
    try {
      // Every member is its own import through the same plan and consent; one at a time, so each
      // sees the slugs the ones before it took. A failure stops there and says what was installed.
      const made: Array<{ readonly slug: string; readonly lead: boolean }> = [];
      const taken = new Set(directory.taken);
      for (const entry of props.items) {
        const plan = planImport({
          parsed: entry.parsed,
          overrides: { name: team === null ? name : "", model, section, pinned, tag: "" },
          signer: team === null ? installSigner(entry.parsed.signature, github) : null,
          context: { root: directory.root, taken, now: new Date().toISOString(), createdWith: CREATED_WITH, driver: providers.driverOf(model.instanceId) },
        });
        const result = await createBot({ environmentId: directory.environmentId, control, plan });
        if (!result.ok) {
          setError(made.length === 0 ? result.error : `Installed ${made.length} of ${props.items.length}; ${entry.parsed.spec.name}: ${result.error}`);
          return;
        }
        taken.add(result.value.slug);
        made.push({ slug: result.value.slug, lead: entry.lead });
      }
      const open = made.find((entry) => entry.lead) ?? made[0];
      if (open !== undefined) void navigate({ to: `/bots/${open.slug}` });
    } catch (cause) {
      setError(errorSentence(cause));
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
      {team !== null ? <TeamSummary items={props.items} onSelect={select} seen={seen} selected={selected} team={team} /> : null}
      {props.draft ? (
        <Alert data-testid="draft-notice" variant="info">
          <InfoIcon />
          <AlertDescription>{DRAFT_NOTICE}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex items-start gap-4 rounded-xl border border-border-soft bg-surface p-4 shadow-card" data-testid="import-bot-card">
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
            <span className="rounded-md bg-control px-1.5 py-px text-[11px] font-medium text-muted-foreground">{props.draft ? "Draft" : "Imported"}</span>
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
              {parsed.pinned ? "integrity checked" : team !== null ? "converted here (no author's digest)" : props.draft ? "drafted here" : "unpinned (no digest)"}
            </span>
            {legacyFile ? (
              <span data-testid="import-legacy-file" title="Exported before the OpenBots name. It imports the same way; new exports end in .openbots.json.">
                {LEGACY_SHARE_EXTENSION} (older name)
              </span>
            ) : null}
          </div>
          {/* A draft is the owner's own: no one to have signed it. */}
          {props.draft ? null : <SignatureLine check={parsed.signature} github={github} />}
        </div>
      </div>

      {summary.danger + summary.warning > 0 || dangerous ? (
        <FormSection inset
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
          {dangerous ? (
            <label className="flex items-start gap-2.5 text-[13px] max-md:min-h-11 max-md:text-[15px]">
              <Checkbox checked={acknowledged} className={cn("mt-0.5", PHONE_HIT)} data-testid="import-acknowledge" onCheckedChange={(checked) => setAcknowledged(checked === true)} />
              <span className="text-text">
                I've read these{team !== null ? ", for every member" : ""}. Install {team !== null ? "them" : "it"} anyway ({team !== null ? "they start" : "it starts"} with nothing connected and every routine paused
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
        <FormSection inset aside={<span>always, before anything is written</span>} testId="import-hidden" title="Removed on install">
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

      {parsed.notices.length + item.notes.length + unknownDrivers.length > 0 ? (
        <ul className="grid gap-1 px-1 text-[13px] text-muted-foreground" data-testid="import-notices">
          {[...parsed.notices, ...item.notes, ...(unknownDrivers.length > 0 ? [`Suggests ${unknownDrivers.join(", ")}, which this server doesn't have; pick a provider below.`] : [])].map((notice) => (
            <li className="flex gap-2" key={notice}>
              <InfoIcon className="mt-0.5 size-3.5 shrink-0" /> {notice}
            </li>
          ))}
        </ul>
      ) : null}

      <FormSection inset aside={<span className="font-mono text-[11px] text-faint">read-only to the Bot</span>} title="Instructions, as the Bot will read them">
        <PersonaPart file="AGENTS.md" title="Rules">
          <Revealed testId="import-rules" text={spec.persona.rules} />
        </PersonaPart>
        <PersonaPart file="SOUL.md" title="Personality">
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

      {parsed.knowledge.length > 0 ? (
        <FormSection inset aside={<span>installed in knowledge/, digests checked</span>} testId="import-knowledge" title="Knowledge files">
          <p className="text-[13px] text-muted-foreground max-md:text-[15px]">Reference notes from the author. The Bot reads them when a task needs them; they aren't its memory.</p>
          {parsed.knowledge.map((file) => (
            <div className="grid gap-1.5" data-path={file.path} data-testid="import-knowledge-file" key={file.path}>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <code className="font-mono text-[12px] text-strong">{file.path}</code>
                <span className="text-[11.5px] text-faint" title={file.integrity}>
                  {formatFileSize(file.size)}
                </span>
              </div>
              <Revealed text={file.text} />
            </div>
          ))}
        </FormSection>
      ) : null}

      <div className="grid gap-6 sm:grid-cols-2">
        <FormSection inset aside={<span>paused</span>} title="Routines">
          <RoutineList empty="No routines." routines={spec.starterRoutines.filter((routine) => routines.some((planned) => planned.key === routine.id))} />
        </FormSection>
        <FormSection inset aside={<span>nothing granted</span>} title="Asks for">
          <ConnectorList connectors={spec.requiredConnectors} note="Requests only. Nothing is connected or granted on import; you connect apps later and choose what each may do." />
        </FormSection>
      </div>

      <FormSection inset title="Install as">
        <div className="grid gap-3 sm:grid-cols-2">
          {team === null ? (
            <Field hint={sameNameHint(botsNamed(name, directory.records))} label="Name">
              {(id) => <Input className={PHONE_INPUT} data-testid="import-install-name" id={id} maxLength={80} onChange={(event) => setName(event.currentTarget.value)} value={name} />}
            </Field>
          ) : null}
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
          {team === null
            ? "Installed as a copy with its own folder and memory."
            : `Each member becomes a separate Bot with a folder and memory of its own, on this model.`}
        </p>
      </FormSection>

      <ActionBar
        error={error}
        start={
          unseen > 0 ? (
            <span className="text-[13px] text-muted-foreground" data-testid="import-unseen">
              Open each Bot above to review it before installing ({props.items.length - unseen} of {props.items.length} seen).
            </span>
          ) : dangerous && !acknowledged ? (
            <span className="text-[13px] text-warning-foreground" data-testid="import-blocked">
              Tick “I've read these” in Review to install.
            </span>
          ) : null
        }
      >
        <Button className={PHONE_TAP} data-testid="import-install" disabled={blocked} onClick={() => void install()} type="button">
          {busy ? <Spinner className="size-4" /> : null}
          {busy ? (props.draft ? "Creating…" : "Installing…") : props.draft ? "Create Bot" : props.items.length > 1 ? `Install ${props.items.length} Bots` : "Install Bot"}
          {busy ? null : <ChordHint chord="mod+enter" className="border-primary-foreground/20 bg-primary-foreground/12 text-primary-foreground" />}
        </Button>
      </ActionBar>
    </div>
  );
}

/** A team file: what it is, its members (pick one to review it), and what doesn't come along. */
function TeamSummary(props: { readonly team: TeamImport; readonly items: ReadonlyArray<PreviewItem>; readonly selected: number; readonly seen: ReadonlySet<number>; readonly onSelect: (index: number) => void }) {
  const { team } = props;
  const apps = teamApps(team);
  return (
    <div className="grid gap-4" data-testid="import-team">
      <div className="flex items-start gap-3 px-1">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-control text-muted-foreground">
          <UsersIcon className="size-5" />
        </span>
        <div className="grid min-w-0 gap-0.5">
          <div className="text-[16px] font-semibold text-strong" data-testid="import-team-name">
            {team.name}
          </div>
          <p className="text-[13px] text-muted-foreground max-md:text-[15px]">{team.summary}</p>
          <p className="text-xs text-faint max-md:text-[13px]" data-format={team.format} data-testid="import-team-format">
            {MAUSBOT_FORMAT_NAMES[team.format]} · {team.members.length} Bot{team.members.length === 1 ? "" : "s"}
            {apps.length > 0 ? ` · asks for ${apps.join(", ")}` : ""}
          </p>
        </div>
      </div>
      {/* Every member with what it would do, before any consent: open one to review all of it. */}
      <ul className="grid gap-1.5" data-testid="import-team-members">
        {props.items.map((entry, index) => {
          const member = entry.parsed.spec;
          const danger = lintSummary(entry.parsed.lint).danger > 0;
          const routines = planRoutines(member.starterRoutines).create;
          const scheduled = member.starterRoutines.filter((routine) => routines.some((planned) => planned.key === routine.id));
          const active = index === props.selected;
          return (
            <li key={member.id}>
              <button
                aria-pressed={active}
                className={cn(
                  "grid w-full grid-cols-[28px_minmax(0,1fr)_auto] items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors max-md:py-3",
                  active ? "border-strong/25 bg-surface shadow-card" : "border-border-soft bg-transparent hover:bg-row-hover",
                )}
                data-danger={danger || undefined}
                data-seen={props.seen.has(index) || undefined}
                data-testid="import-team-member"
                onClick={() => props.onSelect(index)}
                type="button"
              >
                <BotAvatar color={member.avatar.color} shape={member.avatar.shape} size={28} />
                <span className="grid min-w-0 gap-0.5">
                  <span className="flex flex-wrap items-baseline gap-x-2 text-[13.5px] max-md:text-[15px]">
                    <span className="font-semibold text-strong">{member.name}</span>
                    {member.label ? <span className="text-muted-foreground">{member.label}</span> : null}
                    {entry.lead ? <span className="text-[11px] text-faint">lead</span> : null}
                  </span>
                  <span className="text-xs text-muted-foreground max-md:text-[13px]" data-testid="import-team-member-routines">
                    {scheduled.length === 0 ? "No routines" : `${scheduled.map((routine) => `${routine.title} (${describeSchedule(routine.schedule)})`).join(", ")}, paused`}
                  </span>
                  <span className="text-xs text-muted-foreground max-md:text-[13px]" data-testid="import-team-member-apps">
                    {member.requiredConnectors.length === 0 ? "Asks for no apps" : `Asks for ${member.requiredConnectors.map((connector) => `${appName(connector.app)}${connector.optional ? " (optional)" : ""}`).join(", ")}; nothing granted`}
                  </span>
                </span>
                <span className="flex items-center gap-1.5 pt-0.5 text-[11px] text-faint">
                  {danger ? <OctagonAlertIcon className="size-3.5 text-destructive" /> : null}
                  {props.seen.has(index) ? <EyeIcon aria-label="Reviewed" className="size-3.5" /> : <span>Not opened</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {team.notImported.length > 0 ? (
        <FormSection inset aside={<span>listed, not installed</span>} testId="import-not-imported" title="Not imported">
          <ul className="grid gap-1.5 text-[13px] max-md:text-[15px]">
            {team.notImported.map((line) => (
              <li className="grid grid-cols-[16px_minmax(0,1fr)] gap-2" key={line}>
                <BanIcon className="mt-0.5 size-3.5 text-faint" />
                <span className="text-muted-foreground">{line}</span>
              </li>
            ))}
          </ul>
        </FormSection>
      ) : null}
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

/**
 * Whether GitHub lists the key of a signed file among the claimed handle's public SSH signing keys.
 * Asked only for a verified signature that names a handle, with no cookies and no referrer. The
 * request still tells GitHub this machine's IP address and the handle (docs/guide/chat.md "Signed
 * files"), so an answer is kept for 5 minutes while the page is open: previewing the same file
 * again doesn't ask again. Failures aren't kept.
 */
const GITHUB_CACHE_MS = 5 * 60_000;
const githubAnswers = new Map<string, { readonly keys: unknown; readonly at: number } | { readonly missing: true; readonly at: number }>();

async function githubSigningKeys(handle: string, signal: AbortSignal): Promise<{ readonly keys: unknown } | { readonly missing: true } | null> {
  const key = handle.toLowerCase();
  const cached = githubAnswers.get(key);
  if (cached !== undefined && Date.now() - cached.at < GITHUB_CACHE_MS) return cached;
  const response = await fetch(githubSigningKeysUrl(handle), { credentials: "omit", referrerPolicy: "no-referrer", headers: { Accept: "application/vnd.github+json" }, signal });
  const answer = response.status === 404 ? ({ missing: true } as const) : response.ok ? { keys: (await response.json()) as unknown } : null;
  if (answer !== null) githubAnswers.set(key, { ...answer, at: Date.now() });
  return answer;
}

function useGithubCheck(check: SignatureCheck): GithubCheck | null {
  const handle = check.status === "verified" ? check.github : null;
  const publicKey = check.status === "verified" ? check.publicKey : null;
  const [state, setState] = useState<GithubCheck | null>(handle === null ? null : "checking");
  useEffect(() => {
    if (handle === null || publicKey === null) {
      setState(null);
      return;
    }
    setState("checking");
    let live = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    void githubSigningKeys(handle, controller.signal)
      .then((answer) => (answer === null ? ("unreachable" as const) : "missing" in answer ? ("not-listed" as const) : githubListsKey(answer.keys, publicKey) ? ("confirmed" as const) : ("not-listed" as const)))
      .catch(() => "unreachable" as const)
      .then((result) => {
        if (live) setState(result);
      })
      .finally(() => clearTimeout(timer));
    return () => {
      live = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [handle, publicKey]);
  return state;
}

/**
 * Who signed the file, or "Unsigned", in one line. A signature proves which key signed, never
 * what the Bot does; the GitHub line proves only that the account lists that key.
 */
function SignatureLine(props: { readonly check: SignatureCheck; readonly github: GithubCheck | null }) {
  const { check, github } = props;
  const line = (status: string, icon: ReactNode, text: ReactNode, detail?: string) => (
    <div className="flex min-w-0 items-start gap-1.5 text-[12.5px] max-md:text-[14px]" data-github={github ?? undefined} data-status={status} data-testid="import-signature">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="min-w-0">
        <span className="text-text">{text}</span>
        {detail ? <span className="ms-1.5 font-mono text-[11px] break-all text-faint">{detail}</span> : null}
      </span>
    </div>
  );
  switch (check.status) {
    case "unsigned":
      return line("unsigned", <InfoIcon className="size-3.5 text-muted-foreground" />, "Unsigned: nothing says who made it.");
    case "bad":
      return line("bad", <OctagonAlertIcon className="size-3.5 text-destructive" />, `The signature doesn't verify: ${check.reason}. Treat the file as unsigned.`);
    case "unsupported":
      return line("unsupported", <InfoIcon className="size-3.5 text-muted-foreground" />, `Signed with a ${check.keyType} key, which OpenBots can't check yet. Treat it as unsigned.`);
    case "verified": {
      if (check.github === null) return line("verified", <ShieldCheckIcon className="size-3.5 text-success" />, "Signed with an SSH key", check.fingerprint);
      if (github === "confirmed") return line("verified", <ShieldCheckIcon className="size-3.5 text-success" />, <>Key listed on <span className="font-medium text-strong" data-testid="import-signer">@{check.github}</span>'s GitHub</>, check.fingerprint);
      if (github === "not-listed") {
        return line("unproven", <TriangleAlertIcon className="size-3.5 text-warning" />, `Signed, but @${check.github}'s GitHub doesn't list this key: the name is unproven.`, check.fingerprint);
      }
      if (github === "unreachable") return line("verified", <InfoIcon className="size-3.5 text-muted-foreground" />, `Signed with an SSH key; GitHub couldn't be reached to check @${check.github}.`, check.fingerprint);
      return line("verified", <Spinner className="size-3.5" />, `Signed; checking @${check.github} on GitHub…`, check.fingerprint);
    }
  }
}
