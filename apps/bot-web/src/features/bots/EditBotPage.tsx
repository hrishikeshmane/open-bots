/**
 * Bot settings › Profile (`/bots/$slug/edit`): the same form as create, plus the Bot's lifecycle
 * (hide, duplicate, export, delete). Saving writes the persona files through T3's
 * `projects.writeFile` (the owner writes; the agent can't) and the placement through the control API.
 *
 *   /bots/$slug/duplicate, /bots/$slug/delete   the same modal with that dialog open (the palette
 *                                               commands land here; closing it goes back to /edit)
 */
import { useAtomValue } from "@effect/atom-react";
import {
  botsNamed,
  draftFromBot,
  driftedFiles,
  findHiddenChars,
  hiddenInDraft,
  normalizeFolder,
  overlongSection,
  planEdit,
  repairBotSpec,
  restartNote,
  restartState,
  sectionsInUse,
  specDrift,
  specGate,
  startOverSpec,
  stripHiddenChars,
  validateDraft,
  withoutHiddenChars,
  type BotDraft,
  type BotRecord,
} from "@open-bots/bot-kit/bots";
import { SECTION_MAX } from "@open-bots/bot-kit/domain";
import type { BotVoice } from "@open-bots/bot-kit/voice";
import { Alert, AlertDescription, AlertTitle } from "@open-bots/bot-ui/components/alert";
import type { BotFolderInfo } from "@open-bots/bot-kit/control";
import { integrityOf } from "@open-bots/bot-kit/domain";
import { Button } from "@open-bots/bot-ui/components/button";
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Input } from "@open-bots/bot-ui/components/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { toast } from "~/lib/toast";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CODEX_BOTS_INSTANCE_ID, type EnvironmentId } from "@open-bots/t3-adapter";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ChevronRightIcon, CopyIcon, EllipsisIcon, EyeIcon, EyeOffIcon, FileDownIcon, FileWarningIcon, ShieldAlertIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { closeAppModal } from "../../app/shell/appModal";
import { IdentitySection } from "../details/IdentitySection";
import { useBotSettingsIntent } from "./botSettings";
import { baselineAfterMove, formSnapshot, useUnsavedGuard } from "./UnsavedGuard";
import { CREATED_WITH } from "../../app/version";
import { t3 } from "../../connection/client";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { PHONE_DIALOG, PHONE_HIT, PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { useShellState } from "../../connection/hooks";
import { runCommand } from "../../lib/commands";
import { VoiceRow } from "../voice/VoiceRow";
import { BotForm, Field, FormSection } from "./BotForm";
import { deleteKeptLines, hasAppSettings, localStateLine, channelDeleteLines, transcriptsLine } from "./deleteCopy";
import { useChannels } from "../channels/store";
import { botPath } from "../roster/model";
import { currentRoster } from "../roster/useRoster";
import { botAfterDelete, finishDelete } from "./deleteFlow";
import {
  botProviderProblem,
  botsInstanceModel,
  type BotDirectory,
  deleteBot,
  duplicateBot,
  knownBotRoots,
  lastBotRecord,
  modelOf,
  moveBotProvider,
  placeBot,
  saveBot,
  type SessionRestartReport,
  useBotRecord,
} from "../../lib/bots";
import { useServerInfo } from "../../connection/hooks";
import { SettingsFrameFooter } from "../settings/SettingsNav";
import { ActionBar, ChordHint, DirectoryGate, HiddenCharsAlert, isSubmitChord, Notice, sameNameHint } from "./parts";
import { BotModelRows } from "./BotModelPicker";
import { useBotProviderChoices } from "./providers";
import { errorSentence } from "../../lib/errorSentence";

export type EditIntent = "duplicate" | "delete" | null;

/**
 * "{Name} settings › Profile" (features/bots/BotSettingsPage.tsx): the edit form, then the Bot's
 * lifecycle (Hide, Duplicate, Export, Delete) in the "⋯" at its foot. `intent` opens Duplicate or
 * Delete (`/bots/$slug/duplicate`, `/bots/$slug/delete`: the same modal at Profile).
 */
export function BotProfileSettings(props: { readonly slug: string; readonly intent?: EditIntent }) {
  const { slug } = props;
  const { directory, record } = useBotRecord(slug);
  // A repaired bot.json, once saved, makes the record valid and this page swaps the repair view
  // for the plain form: it opens saying "Saved" (B12).
  const [repairSaved, setRepairSaved] = useState(false);
  return (
    <DirectoryGate directory={directory}>
      {record?.spec ? (
        // A Bot deleted and made again elsewhere (a new project) is a new form.
        <EditForm directory={directory} intent={props.intent ?? null} key={`${record.slug}:${record.project?.id ?? ""}`} record={record} startSaved={repairSaved} />
      ) : record?.project && record.specProblem !== null ? (
        <InvalidSpec directory={directory} intent={props.intent ?? null} key={`${record.slug}:${record.project.id}`} onSaved={() => setRepairSaved(true)} record={record} />
      ) : directory.status === "loading" ? null : (
        <Notice title={record ? "This Bot's bot.json can't be read" : `No Bot called “${slug}”`}>
          {record?.specProblem ?? "It may have been deleted, or it lives on another server."}
        </Notice>
      )}
      {record?.spec ? (
        // Its folder is plumbing (calm-ui §1.8): the foot's tooltip has it.
        <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground" data-testid="profile-foot" title={record.workspaceRoot}>
          Hide, duplicate, export or delete
          <EditActionsMenu directory={directory} record={record} />
        </div>
      ) : null}
    </DirectoryGate>
  );
}

/** Bot settings › Profile: the form on the computer; a phone's token sees the profile (its edits are the computer's). */
export function ProfileSection(props: DetailsSectionProps) {
  const intent = useBotSettingsIntent();
  const phone = useIsPhoneCredential();
  const slug = props.selection.kind === "bot" ? props.selection.slug : "";
  return phone ? <IdentitySection selection={props.selection} /> : <BotProfileSettings intent={intent} slug={slug} />;
}

/**
 * Hide, Duplicate, Export and Delete in Profile's "⋯" (simplify-v04 change 8; the roster's row
 * menu has them too). Duplicate and Delete are this page's intents (their dialogs); Delete keeps its
 * type-the-name confirm.
 */
function EditActionsMenu(props: { readonly directory: BotDirectory; readonly record: BotRecord }) {
  const { directory, record } = props;
  const navigate = useNavigate();
  const hidden = record.state?.placement.hidden === true;
  const toggleHidden = async () => {
    const control = launcherControlClient();
    if (directory.environmentId === null || control === null) return;
    const result = await placeBot({ environmentId: directory.environmentId, control, record, placement: { hidden: !hidden } });
    if (!result.ok) toast({ type: "error", title: hidden ? "Couldn't show it" : "Couldn't hide it", description: result.error });
  };
  const open = (intent: "duplicate" | "delete") => void navigate({ to: `/bots/${record.slug}/${intent}`, replace: true });
  return (
    <Menu>
      <MenuTrigger render={<Button aria-label="More actions" className={PHONE_TAP} data-testid="edit-more" size="icon-sm" variant="ghost" />}>
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end" data-testid="edit-menu">
        <MenuItem data-hidden={hidden || undefined} data-testid="toggle-hidden" onClick={() => void toggleHidden()}>
          {hidden ? <EyeIcon /> : <EyeOffIcon />}
          {hidden ? "Show in the sidebar" : "Hide from the sidebar"}
        </MenuItem>
        <MenuItem data-testid="open-duplicate" onClick={() => open("duplicate")}>
          <CopyIcon /> Duplicate…
        </MenuItem>
        <MenuItem data-testid="open-export" onClick={() => void navigate({ to: `/bots/${record.slug}/export` })}>
          <FileDownIcon /> Export…
        </MenuItem>
        <MenuSeparator />
        <MenuItem data-testid="open-delete" onClick={() => open("delete")} variant="destructive">
          <Trash2Icon /> Delete…
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/**
 * A Bot whose bot.json doesn't decode (B12): what is wrong, then the edit form on the smallest
 * repair (`repairBotSpec`: over-long strings shortened, invalid optional fields dropped) or, when
 * nothing can be salvaged, a fresh persona the owner opts into ("Start over"); Delete either way.
 * Saving goes through the usual review gate: the file on disk isn't what open-bots wrote.
 */
function InvalidSpec(props: { readonly directory: BotDirectory; readonly record: BotRecord; readonly intent: EditIntent; readonly onSaved: () => void }) {
  const { directory, record } = props;
  const navigate = useNavigate();
  const environmentId = directory.environmentId;
  const workspaceRoot = record.project?.workspaceRoot ?? null;
  const [raw, setRaw] = useState<string | null | undefined>(undefined);
  const [startOver, setStartOver] = useState(false);
  useEffect(() => {
    if (environmentId === null || workspaceRoot === null) return;
    let cancelled = false;
    void runCommand(t3.files.read, { environmentId, workspaceRoot, path: "bot.json" }).then((result) => {
      if (!cancelled) setRaw(result.ok ? result.value.contents : null);
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, workspaceRoot, record.botJsonIntegrity]);
  const repaired = useMemo(() => (typeof raw === "string" ? repairBotSpec(raw) : null), [raw]);
  const fresh = useMemo(() => (startOver ? startOverSpec(record.slug, CREATED_WITH) : null), [startOver, record.slug]);
  const spec = repaired?.spec ?? fresh;
  const problem = (record.specProblem ?? "").replace(/^bot\.json is invalid: /, "");
  return (
    <>
      <Alert className="mb-6" data-testid="spec-invalid" variant="error">
        <FileWarningIcon />
        <AlertTitle>This Bot's setup file can't be read</AlertTitle>
        <AlertDescription>
          <p className="font-mono text-[12px] break-words max-md:text-[13px]" data-testid="spec-invalid-problem">
            {problem}
          </p>
          {raw === undefined ? null : repaired ? (
            <>
              <p className="mt-1">Repaired in the fields below; nothing is written until you save:</p>
              <ul className="list-disc ps-5" data-testid="spec-repairs">
                {repaired.changes.map((change) => (
                  <li key={change}>{change}</li>
                ))}
              </ul>
            </>
          ) : fresh ? (
            <p className="mt-1">Starting over: the fields below are blank instructions. Saving replaces bot.json; its chat, routines and memory stay.</p>
          ) : (
            <>
              <p className="mt-1">It can't be repaired field by field. Start over with blank instructions (its chat, routines and memory stay), or delete the Bot.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button className={PHONE_TAP} data-testid="spec-start-over" onClick={() => setStartOver(true)} size="sm" type="button" variant="outline">
                  Start over
                </Button>
                <Button className={PHONE_TAP} data-testid="spec-invalid-delete" onClick={() => void navigate({ to: `/bots/${record.slug}/delete`, replace: true })} size="sm" type="button" variant="destructive-outline">
                  <Trash2Icon /> Delete…
                </Button>
              </div>
            </>
          )}
        </AlertDescription>
      </Alert>
      {spec ? (
        <EditForm directory={directory} intent={props.intent} key={repaired ? "repaired" : "fresh"} onSaved={props.onSaved} record={{ ...record, spec }} />
      ) : (
        <DeleteDialog
          directory={directory}
          onOpenChange={(open) => void navigate({ to: `/bots/${record.slug}/${open ? "delete" : "edit"}`, replace: true })}
          open={props.intent === "delete"}
          record={record}
        />
      )}
    </>
  );
}

const GENERATED = ["bot.json", "AGENTS.md", "SOUL.md", "IDENTITY.md", "CLAUDE.md"] as const;

interface FolderCheck {
  /** Generated files someone edited outside open-bots (saving rewrites them). */
  readonly drifted: ReadonlyArray<string>;
  /** Generated files that hold hidden characters (an install from before they were stripped, or a hand edit). */
  readonly hidden: ReadonlyArray<string>;
}

const NO_FINDINGS: FolderCheck = { drifted: [], hidden: [] };

/** What the generated files on disk hold now, against what open-bots wrote. */
function useFolderCheck(environmentId: EnvironmentId | null, record: BotRecord): FolderCheck {
  const [check, setCheck] = useState<FolderCheck>(NO_FINDINGS);
  const generated = record.state?.generated;
  useEffect(() => {
    if (environmentId === null || !record.project) return;
    let cancelled = false;
    const workspaceRoot = record.project.workspaceRoot;
    const paths: ReadonlyArray<string> = generated?.["BOOTSTRAP.md"] ? [...GENERATED, "BOOTSTRAP.md"] : GENERATED;
    void Promise.all(paths.map((path) => runCommand(t3.files.read, { environmentId, workspaceRoot, path }))).then((results) => {
      if (cancelled) return;
      const current = Object.fromEntries(paths.map((path, index) => [path, results[index]?.ok ? results[index].value.contents : null]));
      setCheck({
        drifted: generated ? driftedFiles(current, generated) : [],
        hidden: paths.filter((path) => {
          const contents = current[path];
          return typeof contents === "string" && findHiddenChars(contents).length > 0;
        }),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, generated, record.project, record.botJsonIntegrity]);
  return check;
}

function EditForm(props: {
  readonly directory: BotDirectory;
  readonly record: BotRecord;
  readonly intent: EditIntent;
  /** After a successful save (the repair view lifts it, see BotProfileSettings). */
  readonly onSaved?: () => void;
  /** Open showing "Saved" (a repaired bot.json was just saved). */
  readonly startSaved?: boolean;
}) {
  const { directory, record } = props;
  const spec = record.spec!;
  const navigate = useNavigate();
  const router = useRouter();
  const providers = useBotProviderChoices(directory.environmentId);
  const fallbackModel = modelOf(record) ?? providers.defaultModel ?? { instanceId: "", model: "" };
  const [draft, setDraft] = useState<BotDraft>(() => draftFromBot(spec, record.state, fallbackModel));
  // The Bot's reading voice (BotState voice; null: the default voice), saved with the rest.
  const [voice, setVoice] = useState<BotVoice | null>(() => record.state?.voice ?? null);
  // What was saved (or loaded): leaving with anything else asks first (UnsavedGuard).
  const [baseline, setBaseline] = useState(() => formSnapshot({ draft, voice }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(props.startSaved === true);
  // When the Bot sees what was saved (its sessions restart when a file they load changed).
  const [savedRestart, setSavedRestart] = useState<SessionRestartReport | null>(null);
  const savedNote = restartNote(savedRestart);
  // saveBot refreshes the directory before it returns, so this form can mount before the repair
  // view reports its save: follow the flag when it arrives.
  useEffect(() => {
    if (props.startSaved) setSaved(true);
  }, [props.startSaved]);
  // v1: Bots run only on the bots instance (the fake agent in dev); any other model can't be saved.
  const providerProblem = botProviderProblem(draft.model.instanceId);
  const issues = useMemo(() => ({ ...validateDraft(draft), ...(providerProblem === null ? {} : { model: providerProblem }) }), [draft, providerProblem]);
  const hiddenFields = useMemo(() => hiddenInDraft(draft), [draft]);
  const info = useServerInfo(directory.environmentId);
  const storedModel = modelOf(record);
  const storedProblem = botProviderProblem(storedModel?.instanceId);
  const [moving, setMoving] = useState(false);
  const moveProvider = async () => {
    const control = launcherControlClient();
    if (moving || directory.environmentId === null || control === null) return;
    setMoving(true);
    setError(null);
    const target = botsInstanceModel(info?.providers ?? [], providers.proven);
    const result = await moveBotProvider({ environmentId: directory.environmentId, control, record, model: target });
    setMoving(false);
    if (result.ok) {
      setDraft((current) => ({ ...current, model: target }));
      // Saved by the move: not an unsaved edit (review G2 R3).
      setBaseline((saved) => baselineAfterMove(saved, target));
    } else setError(result.error);
  };
  const longSection = overlongSection(record.state);
  const folder = useFolderCheck(directory.environmentId, record);
  const drift = folder.drifted;
  const hidden = record.state?.placement.hidden === true;
  // bot.json changed outside open-bots (or was never written here): whatever wrote it could have
  // copied memory into the persona, so saving it (which regenerates AGENTS.md and re-enables
  // export) needs an explicit "I checked these fields".
  const specChange = specDrift(record);
  const [reviewed, setReviewed] = useState(false);
  const needsReview = specGate(record, "save", { reviewed }) !== null;

  // bot.json changed elsewhere while the form is open (a hand edit, another tab's save read on
  // focus): the fields start over from it, so a save never puts an older copy back over it. This
  // form's own save is recognised by its digest.
  const ownWrite = useRef<string | null>(null);
  const shownIntegrity = useRef(record.botJsonIntegrity);
  useEffect(() => {
    if (record.botJsonIntegrity === shownIntegrity.current) return;
    shownIntegrity.current = record.botJsonIntegrity;
    if (record.botJsonIntegrity === ownWrite.current || record.spec === null) return;
    const fresh = draftFromBot(record.spec, record.state, fallbackModel);
    setDraft(fresh);
    setBaseline(formSnapshot({ draft: fresh, voice }));
    setReviewed(false);
    setSaved(false);
    // Only a new bot.json resets the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record.botJsonIntegrity]);

  const guard = useUnsavedGuard(!saving && formSnapshot({ draft, voice }) !== baseline, spec.name);
  const setIntent = (intent: EditIntent) => navigate({ to: `/bots/${record.slug}/${intent ?? "edit"}`, replace: true });

  const save = async (toSave: BotDraft = draft) => {
    const control = launcherControlClient();
    if (saving || needsReview || Object.values(validateDraft(toSave)).some(Boolean) || botProviderProblem(toSave.model.instanceId) !== null || directory.environmentId === null || control === null) return;
    setSaving(true);
    setError(null);
    try {
      const plan = planEdit({ spec, state: record.state, draft: toSave, driver: providers.driverOf(toSave.model.instanceId), current: storedModel });
      ownWrite.current = integrityOf(plan.files["bot.json"] ?? "");
      const result = await saveBot({ environmentId: directory.environmentId, control, record, plan, reviewed, driftedFiles: drift, voice });
      if (result.ok) {
        // What was saved has no hidden characters (planEdit strips them): the fields match it now.
        setDraft((current) => (current === toSave ? withoutHiddenChars(current) : current));
        setBaseline(formSnapshot({ draft: withoutHiddenChars(toSave), voice }));
        setSaved(true);
        setSavedRestart(result.value.sessions);
        props.onSaved?.();
      } else setError(result.error);
    } catch (cause) {
      setError(errorSentence(cause));
    } finally {
      setSaving(false);
    }
  };


  return (
    <>
    <form
      data-testid="edit-bot-form"
      id="edit-bot-form"
      onKeyDown={(event) => {
        if (isSubmitChord(event)) {
          event.preventDefault();
          void save();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {specChange !== "ok" ? (
        <Alert className="mb-6" data-testid="spec-drift" variant="error">
          <ShieldAlertIcon />
          <AlertTitle>{specChange === "changed" ? "bot.json was changed outside OpenBots" : "OpenBots didn't write this bot.json"}</AlertTitle>
          <AlertDescription>
            <p>
              Its instructions are in the fields below. Read every field before saving: a change made elsewhere could have copied the Bot's memory into
              them. Saving makes them this Bot's instructions again; until then it can't be exported.
            </p>
            <label className="mt-2 flex items-start gap-2.5 text-[13px] text-text max-md:min-h-11 max-md:text-[15px]">
              <Checkbox checked={reviewed} className={cn("mt-0.5", PHONE_HIT)} data-testid="spec-reviewed" onCheckedChange={(checked) => setReviewed(checked === true)} />
              <span>I've checked these fields; save them as this Bot's instructions.</span>
            </label>
          </AlertDescription>
        </Alert>
      ) : null}
      {storedProblem !== null && storedModel !== null ? (
        <Alert className="mb-6" data-testid="provider-not-allowed" variant="warning">
          <ShieldAlertIcon />
          <AlertTitle>This Bot's provider isn't allowed</AlertTitle>
          <AlertDescription>
            <p>
              It runs on “{info?.providers.find((provider) => provider.instanceId === storedModel.instanceId)?.displayName ?? storedModel.instanceId}”. In this version
              Bots run only on Bots (Claude) or Bots (Codex), whose apps, files and approvals OpenBots locks down. Moving it also moves its routines.
            </p>
            <Button className={cn("mt-2 w-fit", PHONE_TAP)} data-testid="provider-move" disabled={moving} onClick={() => void moveProvider()} size="sm" type="button">
              {moving ? <Spinner className="size-4" /> : null}
              Move to Bots (Claude)
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      <HiddenCharsAlert
        busy={saving}
        className="mb-6"
        fields={hiddenFields}
        files={folder.hidden}
        onRemove={() => {
          const clean = withoutHiddenChars(draft);
          setSaved(false);
          setDraft(clean);
          void save(clean);
        }}
        saves
      />
      {drift.filter((path) => path !== "bot.json").length > 0 ? (
        <Alert className="mb-6" variant="warning">
          <TriangleAlertIcon />
          <AlertTitle>Edited outside OpenBots: {drift.filter((path) => path !== "bot.json").join(", ")}</AlertTitle>
          <AlertDescription>bot.json is the source of truth. Saving rewrites these files from the fields below.</AlertDescription>
        </Alert>
      ) : null}
      <BotForm
        slug={record.slug}
        draft={draft}
        issues={issues}
        nameHint={sameNameHint(botsNamed(draft.name, directory.records, record.slug))}
        sectionHint={
          longSection !== null && draft.section === longSection.shortened ? (
            <span className="text-warning-foreground" data-testid="section-shortened">
              Shortened: this Bot's section had {longSection.stored.length} characters, more than the {SECTION_MAX} a section can have (“{longSection.stored}”).
              Saving moves it to the shorter name.
            </span>
          ) : undefined
        }
        onChange={(patch) => {
          setSaved(false);
          setDraft((current) => ({ ...current, ...patch }));
        }}
        comingLater={providers.comingLater}
        modelPicker={
          <BotModelRows
            botName={draft.name.trim() || spec.name}
            environmentId={directory.environmentId}
            onChange={(model) => {
              setSaved(false);
              setDraft((current) => ({ ...current, model }));
            }}
            slug={record.slug}
            value={draft.model}
          />
        }
        modelNote={providers.unavailableNote(draft.model)}
        provenModels={providers.proven}
        providers={providers.choices}
        sections={sectionsInUse(directory.records)}
      />
      {/* Read aloud's voice on this device: one row (calm-ui), saved with Save. */}
      <FormSection className="mt-8" title="Voice">
        <VoiceRow
          botName={draft.name || spec.name}
          onChange={(next) => {
            setSaved(false);
            setVoice(next);
          }}
          value={voice}
        />
      </FormSection>
      {/* In the settings frame's footer bar (SettingsFrameFooter): under the page, never over it. The buttons leave
          the form's DOM, so Save names the form; ⌘↩ still reaches the form's onKeyDown through React's tree. */}
      <SettingsFrameFooter>
      <ActionBar
        error={error}
        plain
        start={
          needsReview ? (
            <span className="text-sm text-warning-foreground">Tick “I've checked these fields” at the top to save.</span>
          ) : saved ? (
            <span className="text-sm text-success-foreground" data-restart={restartState(savedRestart)} data-testid="saved">
              {savedNote ? `Saved · ${savedNote}` : "Saved"}
            </span>
          ) : null
        }
      >
        <Button className={PHONE_TAP} onClick={() => closeAppModal(router)} size="sm" type="button" variant="ghost">
          Cancel
        </Button>
        <Button className={PHONE_TAP} data-testid="save-bot" disabled={saving || needsReview || providerProblem !== null} form="edit-bot-form" type="submit">
          {saving ? <Spinner className="size-4" /> : null}
          {saving ? "Saving…" : "Save"}
          {saving ? null : <ChordHint chord="mod+enter" className="border-primary-foreground/20 bg-primary-foreground/12 text-primary-foreground" />}
        </Button>
      </ActionBar>
      </SettingsFrameFooter>
    </form>
    {/* Outside the form: React events bubble through portals, and ⌘↩ here must not save the form. */}
    {guard.dialog}
    <DuplicateDialog directory={directory} onOpenChange={(open) => void setIntent(open ? "duplicate" : null)} open={props.intent === "duplicate"} record={record} />
    <DeleteDialog directory={directory} onOpenChange={(open) => void setIntent(open ? "delete" : null)} open={props.intent === "delete"} record={record} />
    </>
  );
}


function DuplicateDialog(props: { readonly directory: BotDirectory; readonly record: BotRecord; readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const { directory, record } = props;
  const navigate = useNavigate();
  const providers = useBotProviderChoices(directory.environmentId);
  const [name, setName] = useState(`${record.spec?.name ?? record.slug} copy`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A copy records this bot.json as its own clean baseline: only one open-bots wrote.
  const blocked = specGate(record, "duplicate");
  // Invisible characters are stripped from names: only what's visible counts.
  const visibleName = stripHiddenChars(name).trim() !== "";
  const duplicate = async () => {
    const control = launcherControlClient();
    const model = modelOf(record) ?? providers.defaultModel;
    if (busy || blocked !== null || !model || directory.environmentId === null || directory.root === null || control === null || !visibleName) return;
    setBusy(true);
    setError(null);
    try {
      const result = await duplicateBot({
        environmentId: directory.environmentId,
        control,
        record,
        name,
        model,
        context: { root: directory.root, taken: directory.taken, now: new Date().toISOString(), createdWith: CREATED_WITH, driver: providers.driverOf(model.instanceId) },
      });
      if (result.ok) void navigate({ to: `/bots/${result.value.slug}` });
      else setError(result.error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup className={PHONE_DIALOG} data-testid="duplicate-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg">Duplicate {record.spec?.name}</DialogTitle>
          <DialogDescription>The copy gets the instructions and starter routines (paused). Memory, chats and connected apps stay with the original.</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {blocked !== null ? (
            <Alert data-testid="duplicate-blocked" variant="error">
              <ShieldAlertIcon />
              <AlertTitle>Not duplicated: {specDrift(record) === "changed" ? "bot.json was changed outside OpenBots" : "OpenBots didn't write this bot.json"}</AlertTitle>
              <AlertDescription>
                A change made elsewhere could have copied the Bot's memory into its instructions, and the copy would keep it as its own. Close this, check
                the fields on this page and save them; then duplicate.
              </AlertDescription>
            </Alert>
          ) : null}
          <Field error={error ?? undefined} hint={sameNameHint(botsNamed(name, directory.records))} label="Name of the copy">
            {(id) => (
              <Input
                autoFocus
                className={PHONE_INPUT}
                data-testid="duplicate-name"
                id={id}
                maxLength={80}
                onChange={(event) => setName(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void duplicate();
                  }
                }}
                value={name}
              />
            )}
          </Field>
        </DialogPanel>
        <DialogFooter>
          <Button className={PHONE_TAP} onClick={() => props.onOpenChange(false)} type="button" variant="ghost">
            Cancel
          </Button>
          <Button className={PHONE_TAP} data-testid="confirm-duplicate" disabled={busy || blocked !== null || !visibleName} onClick={() => void duplicate()} type="button">
            {busy ? <Spinner className="size-4" /> : null}
            Duplicate
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Grok's dialog buttons: pills. */
const DIALOG_PILL = "rounded-full before:rounded-full";

/**
 * Delete (FLOW-WALK A22): one sentence and a red "Delete {name}", what goes and stays folded under
 * "What's removed". Typing the slug guards only a Bot with work under way: connected apps or a
 * routine that is on. Confirming closes the dialog and the modal on the next Bot at once; the
 * delete finishes behind it and a toast says how it ended (./deleteFlow).
 */
function DeleteDialog(props: { readonly directory: BotDirectory; readonly record: BotRecord; readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const { directory, record } = props;
  const navigate = useNavigate();
  const shell = useShellState(directory.environmentId);
  const routines = useAtomValue(t3.routines.listAtom(directory.environmentId));
  const folder = useFolderInfo(record.slug, props.open);
  const [typed, setTyped] = useState("");
  // Opened, the focus waits on Cancel (the slug field takes it when there is one): Enter never deletes unasked.
  const cancel = useRef<HTMLButtonElement>(null);
  const name = record.spec?.name ?? record.slug;
  const threads = record.project ? (shell?.threads ?? []).filter((thread) => thread.projectId === record.project?.id).length : 0;
  const botRoutines = record.project ? routines.routines.filter((routine) => routine.projectId === record.project?.id) : [];
  const routineCount = botRoutines.length;
  const managed = directory.roots.some((root) => normalizeFolder(record.workspaceRoot) === `${normalizeFolder(root)}/${record.slug}`);
  const checkouts = managed ? (folder?.checkouts ?? []) : [];
  const unreadable = managed ? (folder?.unreadable ?? []) : [];
  const guarded = (record.state?.grants.length ?? 0) > 0 || botRoutines.some((routine) => routine.enabled);
  const confirmed = (!guarded || typed.trim() === record.slug) && checkouts.length === 0 && unreadable.length === 0;

  const remove = () => {
    const control = launcherControlClient();
    const environmentId = directory.environmentId;
    if (!confirmed || environmentId === null || control === null) return;
    const next = botAfterDelete(currentRoster().view.order, record.slug);
    void navigate({ to: next === null ? "/" : botPath(next), replace: true });
    void finishDelete({
      name,
      slug: record.slug,
      remove: () => deleteBot({ environmentId, control, record: lastBotRecord(record.slug)?.record ?? record, roots: knownBotRoots(environmentId) ?? directory.roots }),
    });
  };
  const transcripts = managed ? transcriptsLine(folder?.transcripts) : null;
  // Until the folder info answers, nothing is claimed either way about what stays.
  const onCodex = record.state?.providerInstanceId === CODEX_BOTS_INSTANCE_ID || record.homeThread?.providerInstanceId === CODEX_BOTS_INSTANCE_ID;
  // A Bot moved here from Claude keeps its grants (`withModelState`) and the delete removes them:
  // its connector settings go too (review R4).
  const hadApps = hasAppSettings({ onCodex, grants: record.state?.grants.length ?? 0 });
  // Its Slack and Telegram links, named (the launcher removes the bindings and the words with it).
  const channelList = useChannels().list;
  const channelLines = (channelList?.surfaces ?? []).map((view) => channelDeleteLines(view.surface, { bound: view.bot?.botId === record.slug && view.bot.gone !== true, hasChat: view.chat?.botId === record.slug || view.chats.some((chat) => chat.botId === record.slug) }));
  const kept = [...(folder === null && managed ? [] : deleteKeptLines({ managed, transcripts: folder?.transcripts, codex: onCodex })), ...channelLines.flatMap((lines) => (lines.kept ? [lines.kept] : []))];

  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup className={PHONE_DIALOG} data-testid="delete-dialog" initialFocus={guarded ? undefined : cancel}>
        <DialogHeader>
          <DialogTitle className="text-lg">Delete {name}?</DialogTitle>
          <DialogDescription>
            Deletes {name}, its chats and memory.{" "}
            <Link className="text-foreground underline-offset-4 hover:underline" params={{ slug: record.slug }} to="/bots/$slug/export">
              Export first
            </Link>{" "}
            to keep a copy.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="grid gap-4">
          <Collapsible>
            <CollapsibleTrigger
              className="-mx-1 flex min-h-8 items-center gap-1 rounded-md px-1 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 max-md:text-[15px] [&[data-panel-open]>svg]:rotate-90"
              data-testid="delete-details-toggle"
            >
              What's removed
              <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 transition-transform duration-(--duration-press) ease-(--ease-out) motion-reduce:transition-none" />
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="grid gap-3 pt-2">
                <ul className="grid gap-1.5 text-[13px] text-text max-md:text-[15px]" data-testid="delete-summary">
                  <li>• Its home chat{threads > 1 ? ` and ${threads - 1} other chat${threads - 1 === 1 ? "" : "s"}` : ""}</li>
                  {routineCount > 0 ? <li>• {`${routineCount} routine${routineCount === 1 ? "" : "s"}`}</li> : null}
                  <li>• {managed ? `Its folder${folder && folder.entries > 0 ? ` (${folder.entries} file${folder.entries === 1 ? "" : "s"})` : ""}, memory included` : "Not its folder (outside the Bots folder, left in place)"}</li>
                  {transcripts ? <li data-testid="delete-transcripts">• {transcripts}</li> : null}
                  {channelLines.map((lines, index) => (lines.goes ? <li data-testid={`delete-${channelList?.surfaces[index]?.surface ?? "slack"}`} key={lines.goes}>• {lines.goes}</li> : null))}
                  <li>• {localStateLine({ apps: hadApps })}</li>
                </ul>
                {kept.length > 0 ? (
                  <div className="grid gap-1 text-[12.5px] text-muted-foreground max-md:text-sm" data-testid="delete-kept">
                    <p className="font-medium text-text">Kept</p>
                    <ul className="grid gap-1">
                      {kept.map((line) => (
                        <li key={line}>• {line}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </CollapsiblePanel>
          </Collapsible>
          {checkouts.length > 0 ? (
            <Alert data-testid="delete-checkouts" variant="warning">
              <TriangleAlertIcon />
              <AlertTitle>The folder holds a git checkout</AlertTitle>
              <AlertDescription>
                Move {checkouts.length === 1 ? "it" : "them"} out first; OpenBots never deletes a repository:{" "}
                {checkouts.slice(0, 5).map((path) => (
                  <code className="me-1 font-mono text-[11.5px]" key={path}>
                    {path}
                  </code>
                ))}
              </AlertDescription>
            </Alert>
          ) : null}
          {unreadable.length > 0 ? (
            <Alert data-testid="delete-unreadable" variant="warning">
              <TriangleAlertIcon />
              <AlertTitle>Part of the folder can't be read</AlertTitle>
              <AlertDescription>
                OpenBots only deletes what it can check. Give it read access again (or move these out) first:{" "}
                {unreadable.slice(0, 5).map((path) => (
                  <code className="me-1 font-mono text-[11.5px]" key={path}>
                    {path}
                  </code>
                ))}
              </AlertDescription>
            </Alert>
          ) : null}
          {guarded ? (
            <Field hint="It has apps or routines on, so this asks once more." label={`Type ${record.slug} to confirm`}>
              {(id) => (
                <Input
                  autoComplete="off"
                  autoFocus
                  className={PHONE_INPUT}
                  data-testid="delete-confirm-input"
                  font="mono"
                  id={id}
                  onChange={(event) => setTyped(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      remove();
                    }
                  }}
                  spellCheck={false}
                  value={typed}
                />
              )}
            </Field>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button className={cn(DIALOG_PILL, PHONE_TAP)} onClick={() => props.onOpenChange(false)} ref={cancel} type="button" variant="ghost">
            Cancel
          </Button>
          <Button className={cn(DIALOG_PILL, PHONE_TAP)} data-testid="confirm-delete" disabled={!confirmed} onClick={remove} type="button" variant="destructive">
            Delete {name}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}


/** What deleting a Bot's folder would remove (the control API walks it), while the dialog is open. */
function useFolderInfo(slug: string, open: boolean): BotFolderInfo | null {
  const [info, setInfo] = useState<BotFolderInfo | null>(null);
  useEffect(() => {
    const control = launcherControlClient();
    if (!open || control === null) return;
    let cancelled = false;
    void control.botFolder(slug).then((result) => {
      if (!cancelled) setInfo(result.ok ? result.value : null);
    });
    return () => {
      cancelled = true;
    };
  }, [slug, open]);
  return info;
}
