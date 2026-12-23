/**
 * New Bot: a route modal over the page that opened it, like Settings (app/shell/appModal; opened
 * cold it is over Home). Esc, the X and the backdrop close it there. A tap on a template previews
 * what it makes, Create there makes it (v0.7 §0); Customize opens the form. The frame is the
 * `/bots/new` layout route, so it stays mounted (no second open animation) while the step under it
 * changes:
 *
 *   /bots/new              the gallery: a search and category chips over the template rows (it opens
 *                          in the search; ↓ moves to the rows, one Tab stop with ↑ ↓; a tile previews;
 *                          1–9 move to a row while the gallery has focus, / searches; New room once
 *                          there are two Bots)
 *   /bots/new?preview=<t>  the gallery with that template's preview open: a step Back closes (./previewStep)
 *   /bots/new/describe     Describe a Bot: one model turn drafts it into the import preview (bot-kit describe.ts)
 *   /bots/new/<template>   the form, from a template (chief-of-staff, inbox-triage…): short, the rest under More options
 *   /bots/new/blank        the form, blank (power users go straight here)
 */
import {
  botsNamed,
  catalogCategories,
  searchTemplates,
  type TemplateCategory,
  draftFromTemplate,
  findTemplate,
  hiddenInDraft,
  planNewBot,
  sectionsInUse,
  suggestAvatar,
  validateDraft,
  withoutHiddenChars,
  type BotDraft,
  type BotTemplate,
} from "@open-bots/bot-kit/bots";
import { LOCAL_ONLY_MESSAGE } from "@open-bots/bot-kit/control";
import { AppRouteModal, AppRouteModalClose } from "@open-bots/bot-ui/components/AppRouteModal";
import { Button } from "@open-bots/bot-ui/components/button";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { SettingsSection } from "@open-bots/bot-ui/components/settingsLayout";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { CLOSE_BUTTON_CLASS } from "@open-bots/bot-ui/components/dialog";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CODEX_BOTS_INSTANCE_ID } from "@open-bots/t3-adapter";
import { Link, Outlet, useNavigate, useParams, useRouter } from "@tanstack/react-router";
import { MIN_ROOM_BOTS } from "@open-bots/bot-kit/rooms";
import { ArrowLeftIcon, ChevronRightIcon, FileUpIcon, PlusIcon, SparklesIcon, UsersIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { botPath } from "../../app/shell/selection";
import { closeAppModal, modalMayClose } from "../../app/shell/appModal";
import { SearchField } from "../../app/shell/SearchField";
import { useShell } from "../../app/shell/ShellContext";
import { CREATED_WITH } from "../../app/version";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { usePrefs } from "../../lib/prefs";
import { PHONE_HIT, PHONE_TAP } from "../connection/ui";
import { BotForm, FormRow, FormSection } from "./BotForm";
import { createBot, useBotDirectory } from "../../lib/bots";
import { ActionBar, ChordHint, DirectoryGate, HiddenCharsAlert, isSubmitChord, sameNameHint } from "./parts";
import { DescribeBot } from "./DescribeBot";
import { TemplateTiles } from "./TemplateTiles";
import { useTemplatePreviewStep } from "./previewStep";
import { sameModel, useBotProviderChoices } from "./providers";
import { templateStartsLine } from "./templateCopy";
import { RoomRefusalLink } from "./DeleteUnusedBotLink";
import { errorSentence } from "../../lib/errorSentence";
import { clearNewBotDraft, newBotDraftKey, readNewBotDraft, writeNewBotDraft } from "./newBotDraft";
import { handNewBotTheTyping } from "./newBotChat";

/** The step's quiet crumb after "New Bot": none over the gallery. */
function stepCrumb(start: string | undefined): string | undefined {
  if (start === "describe") return "Describe it";
  if (start === "blank") return "Blank";
  const template = findTemplate(start);
  return template ? `From the ${template.name} template` : undefined;
}

/**
 * `/bots/new`'s frame: Settings' modal (features/settings/SettingsNav `SettingsModalFrame`: the
 * canvas surface, 22px corners, 665px tall, the 19px title and the round close; a phone's full screen
 * with a 64px header) in one column 704px wide, so its content is Settings' own 640px measure. A
 * phone's token can't make Bots: the line says so inside the frame (features/connection/LocalOnly).
 */
export function NewBotModal() {
  const router = useRouter();
  const phone = useShell().mode === "phone";
  const phoneCredential = useIsPhoneCredential();
  const directory = useBotDirectory();
  const { template: start } = useParams({ strict: false }) as { template?: string };
  const crumb = stepCrumb(start);
  const importButton = phoneCredential ? null : (
    <Button
      className={cn("text-muted-foreground hover:text-foreground", phone ? PHONE_TAP : "h-9 self-start rounded-full px-3 sm:h-9")}
      data-testid="new-bot-import"
      render={<Link to="/bots/import" />}
      size="sm"
      variant="ghost"
    >
      <FileUpIcon /> Import
    </Button>
  );
  return (
    <AppRouteModal
      className="bg-canvas md:h-[min(665px,88vh)] md:max-h-none md:w-[min(704px,92vw)] md:max-w-none md:rounded-[14px] md:border-border-soft"
      label="New Bot"
      onBeforeClose={modalMayClose}
      onClose={() => closeAppModal(router)}
    >
      {phone ? (
        <header className="flex h-16 shrink-0 items-center gap-2.5 px-4" data-slot="page-header">
          <h1 className="min-w-0 flex-1 truncate text-17 font-medium text-strong">New Bot</h1>
          {importButton}
          <AppRouteModalClose className="size-11! rounded-full bg-surface" />
        </header>
      ) : (
        <header className="flex shrink-0 items-center gap-1.5 ps-8 pe-3 pt-3" data-slot="page-header">
          <h1 className="min-w-0 flex-1 truncate pt-4 pb-1 text-19 font-medium tracking-[-0.01em] text-strong" data-slot="page-title">
            New Bot
            {crumb ? (
              <span className="ms-2.5 text-15 font-normal tracking-normal text-muted-foreground" data-testid="new-bot-crumb">
                {crumb}
              </span>
            ) : null}
          </h1>
          {importButton}
          <AppRouteModalClose className={cn("self-start", CLOSE_BUTTON_CLASS)} />
        </header>
      )}
      {/* Settings' scroller: its labels, cards and pills (settings.css), so New Bot reads as the same app. */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-settings-scroll="">
        <div className="min-w-0 px-8 pt-5 pb-10 max-md:px-4 max-md:pt-1" data-testid="new-bot">
          {phoneCredential ? (
            <EmptyState data-testid="local-only-page" line={`${LOCAL_ONLY_MESSAGE} A phone can chat with your Bots and answer them, not change what they can do.`} />
          ) : (
            <DirectoryGate directory={directory}>
              <Outlet />
            </DirectoryGate>
          )}
        </div>
      </div>
    </AppRouteModal>
  );
}

/** The step under the frame: the gallery, Describe, or the form (a template's or blank). */
export function NewBotStep() {
  const { template: start } = useParams({ strict: false }) as { template?: string };
  const template = findTemplate(start);
  if (start === "describe") return <DescribeBot />;
  if (template !== undefined || start === "blank") return <NewBotForm key={template?.id ?? "blank"} template={template} />;
  return <TemplateGallery />;
}

/** A category chip, as Connect apps draws them (Grok's pills: grey, the chosen one white). */
// A phone's chip is a 36px pill inside a clear 4px border: the tap is 44px (QA Q-17), the look and the gaps as before.
const CHIP = "h-9 shrink-0 rounded-full border-transparent bg-control px-3.5 text-14 font-normal text-foreground hover:bg-control/80 data-pressed:bg-primary data-pressed:text-primary-foreground touch:h-11 max-md:border-4 max-md:bg-clip-padding md:h-7 finger:h-11 finger:min-w-11 finger:border-4 finger:bg-clip-padding md:min-w-0 md:px-3 md:text-13.5";

/** "Start blank", the catalog (a search, category chips, a preview per template) and "Describe". */
function TemplateGallery() {
  const visibleBots = useBotDirectory().records.filter((record) => record.state?.placement.hidden !== true).length;
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<TemplateCategory | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => searchTemplates(query, category), [query, category]);
  // A template's preview is a step in the URL (`?preview=`): Back closes it, a second Back closes New Bot (QA h-13).
  const previewStep = useTemplatePreviewStep();
  // "/" searches (the gallery's one shortcut, as T3's lists); no bare letters: B, I and D fired from
  // anywhere on the page (v0.7 §0). Start blank, Describe and Import are rows and a header button.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      // A dialog over New Bot (a template's preview, the palette) has the key; New Bot itself is one.
      if (document.querySelector("[role=dialog]:not([data-app-modal]),[role=alertdialog]") !== null) return;
      event.preventDefault();
      search.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="grid min-w-0 gap-8" data-testid="template-gallery">
      {/* First, so who knows what they want never scrolls past every template. */}
      <SettingsSection hideTitle title="Start blank">
        <OwnRow description="Name, instructions and model. Nothing else." icon={<PlusIcon />} testId="template-blank" title="Start blank" to="/bots/new/blank" />
      </SettingsSection>
      {/* T3's settings layout: a section title over one group of rows (the tiles are those rows). */}
      <SettingsSection title="Or start from a template" variant="plain">
        <div className="grid min-w-0 gap-3">
          {/* Connect apps' search (T3's InputGroup) and the routine dialog's chips (T3's ToggleGroup). */}
          <SearchField label="Search templates" onValueChange={setQuery} ref={search} testId="template-search" value={query} />
          {/* Connect apps' pills: one row that scrolls sideways on a phone, never a second line. */}
          <ToggleGroup
            aria-label="Category"
            className="-mx-1 min-w-0 max-w-[calc(100%+0.5rem)] flex-nowrap gap-2 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] max-md:-mx-2 max-md:-my-1 max-md:max-w-[calc(100%+1rem)] max-md:gap-0"
            data-testid="template-categories"
            onValueChange={(value) => {
              const next = value[0];
              setCategory(next === undefined || next === "all" ? null : (next as TemplateCategory));
            }}
            value={[category ?? "all"]}
            variant="default"
          >
            {(["all", ...catalogCategories()] as const).map((chip) => (
              <Toggle className={CHIP} data-testid={`template-category-${chip}`} key={chip} value={chip}>
                {chip === "all" ? "All" : chip}
              </Toggle>
            ))}
          </ToggleGroup>
          <TemplateTiles autoFocus entry={search} keys step={previewStep} templates={shown} />
          {/* "Describe the Bot you want" is the row just below: no second link to it here. */}
          {shown.length === 0 ? <EmptyState data-testid="template-none" line={query.trim() ? `No templates match “${query.trim()}”.` : "No templates here yet."} variant="inline" /> : null}
        </div>
      </SettingsSection>
      <SettingsSection title="More ways to start">
        {/* The quiet way into New room besides ⌘K (v0.5 QA design note): where you go to make
            something, and only once there are Bots enough for one. Nothing on the resting screens. */}
        {visibleBots >= MIN_ROOM_BOTS ? <OwnRow description="Two to six of your Bots in one conversation." icon={<UsersIcon />} testId="template-new-room" title="New group chat" to="/rooms/new" /> : null}
        <OwnRow description="Say what it should do. You check the draft before it's made." icon={<SparklesIcon />} testId="template-describe" title="Describe the Bot you want" to="/bots/new/describe" />
      </SettingsSection>
    </div>
  );
}

/** A row that opens a page: T3's SettingsRow type, the whole row the link. */
function OwnRow(props: { readonly title: string; readonly description: string; readonly icon: ReactNode; readonly testId: string; readonly to: string; readonly titleHint?: string }) {
  return (
    <Link
      className="flex min-w-0 items-center gap-3 px-3 py-3 text-left outline-none transition-colors duration-(--duration-press) first:rounded-t-xl last:rounded-b-xl hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-accent/60 sm:px-4"
      data-testid={props.testId}
      title={props.titleHint}
      to={props.to}
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-control text-muted-foreground [&_svg]:size-4">{props.icon}</span>
      <span className="min-w-0 flex-1 space-y-1">
        <span className="block text-sm font-medium text-foreground">{props.title}</span>
        <span className="block text-xs leading-normal text-faint">{props.description}</span>
      </span>
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}

export function NewBotForm(props: { readonly template: BotTemplate | undefined }) {
  const navigate = useNavigate();
  const directory = useBotDirectory();
  const prefs = usePrefs();
  const providers = useBotProviderChoices(directory.environmentId);
  const usedColors = useMemo(() => directory.records.flatMap((record) => (record.spec ? [record.spec.avatar.color] : [])), [directory.records]);
  // What you typed here before a reload comes back, as the composer's draft does.
  const keptKey = newBotDraftKey(props.template?.id);
  const [kept] = useState(() => readNewBotDraft(keptKey));
  const [draft, setDraft] = useState<BotDraft>(
    () =>
      kept?.draft ??
      draftFromTemplate(props.template, {
        model: providers.defaultModel ?? { instanceId: "", model: "" },
        avatar: suggestAvatar(props.template?.name ?? "", usedColors),
      }),
  );
  // The server's providers can arrive after the first render.
  useEffect(() => {
    if (!draft.model.instanceId && providers.defaultModel) setDraft((current) => ({ ...current, model: providers.defaultModel! }));
  }, [providers.defaultModel, draft.model.instanceId]);
  // A blank Bot's avatar follows its name until someone picks one.
  const [avatarTouched, setAvatarTouched] = useState(props.template !== undefined || kept?.avatarTouched === true);
  // Kept from the first edit on (an untouched form keeps nothing), forgotten once the Bot is made.
  const edited = useRef(kept !== null);
  useEffect(() => {
    if (edited.current) writeNewBotDraft(keptKey, { draft, avatarTouched });
  }, [keptKey, draft, avatarTouched]);
  // The creation intro (bot-kit intro.ts); Settings › New Bots sets the default.
  const [skipIntro, setSkipIntro] = useState(() => !prefs.newBotIntro);
  const [saving, setSaving] = useState(false);
  // The slug being made: it joins the list before this page is left, and is no other Bot with the name.
  const [making, setMaking] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  // A refusal for room: its words get the link to a Bot to delete (./DeleteUnusedBotLink).
  const [refusal, setRefusal] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const issues = useMemo(() => validateDraft(draft), [draft]);
  const hiddenFields = useMemo(() => hiddenInDraft(draft), [draft]);
  // An empty name only counts once someone tries to create.
  const { name: _nameIssue, ...withoutName } = issues;
  const shownIssues = submitted ? issues : withoutName;

  const update = (patch: Partial<BotDraft>) => {
    edited.current = true;
    if (patch.avatar) setAvatarTouched(true);
    setDraft((current) => {
      const next = { ...current, ...patch };
      return !avatarTouched && patch.name !== undefined && !patch.avatar ? { ...next, avatar: suggestAvatar(patch.name, usedColors) } : next;
    });
  };

  const submit = async () => {
    setSubmitted(true);
    const control = launcherControlClient();
    if (saving || Object.values(issues).some(Boolean) || directory.environmentId === null || directory.root === null || control === null) return;
    setSaving(true);
    setError(null);
    setRefusal(null);
    try {
      const plan = planNewBot({
        draft,
        template: props.template,
        context: {
          root: directory.root,
          taken: directory.taken,
          now: new Date().toISOString(),
          createdWith: CREATED_WITH,
          driver: providers.driverOf(draft.model.instanceId),
        },
      });
      setMaking(plan.slug);
      const result = await createBot({ environmentId: directory.environmentId, control, plan, intro: !skipIntro });
      if (!result.ok) {
        setError(result.error);
        setRefusal(result.code ?? null);
        return;
      }
      edited.current = false;
      clearNewBotDraft(keptKey);
      // Straight into its chat (simplify-v04 change 8): a Bot that needs an app asks there, with the connect-app card.
      handNewBotTheTyping(directory.environmentId, result.value);
      // In the form's place: Back is the page before it, not an empty form.
      void navigate({ to: botPath(result.value.slug), replace: true });
    } catch (cause) {
      setError(errorSentence(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    // Fades in under the closing preview (or over the gallery it replaces), so Customize is no hard cut.
    <form
      className="enter-fade"
      data-testid="new-bot-form"
      onKeyDown={(event) => {
        if (isSubmitChord(event)) {
          event.preventDefault();
          void submit();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <HiddenCharsAlert className="mb-6" fields={hiddenFields} onRemove={() => setDraft((current) => withoutHiddenChars(current))} />
      <BotForm
        autoFocusName
        creating
        comingLater={providers.comingLater}
        draft={draft}
        fold
        issues={shownIssues}
        modelNote={providers.unavailableNote(draft.model) ?? (sameModel(draft.model, providers.defaultModel) ? providers.defaultNote : null)}
        moreOptions={
          <FormSection testId="bot-intro" title="First chat">
            <FormRow
              control={<Switch aria-label="Skip intro" checked={skipIntro} className={PHONE_HIT} data-testid="skip-intro" onCheckedChange={setSkipIntro} />}
              description={<span data-testid="skip-intro-note">{skipIntro ? "Its chat opens empty." : "It opens with a short hello: what it does and how to start."}</span>}
              label
              title="Skip intro"
            />
          </FormSection>
        }
        nameHint={sameNameHint(botsNamed(draft.name, directory.records, making))}
        onChange={update}
        provenModels={providers.proven}
        providers={providers.choices}
        sections={sectionsInUse(directory.records)}
      />
      {props.template ? (
        <p className="mt-4 px-3 text-xs text-muted-foreground sm:px-4" data-testid="template-starts-with">
          {templateStartsLine(props.template, { apps: draft.model.instanceId !== CODEX_BOTS_INSTANCE_ID })}
        </p>
      ) : null}
      {providers.choices.length === 0 ? (
        <p className="mt-4 px-3 text-xs text-warning-foreground sm:px-4" data-testid="no-provider">
          Bots can't run here yet: sign in to Claude Code on your computer, then reload.
        </p>
      ) : null}
      <ActionBar
        className="-mx-8 px-8 max-md:-mx-4 max-md:px-4"
        error={error}
        errorAction={refusal !== null ? <RoomRefusalLink code={refusal} /> : null}
        start={
          <Button className={PHONE_TAP} render={<Link to="/bots/new" />} size="sm" variant="ghost">
            <ArrowLeftIcon /> Templates
          </Button>
        }
      >
        <Button className={PHONE_TAP} busy={saving} data-testid="create-bot" disabled={providers.choices.length === 0} type="submit">
          {saving ? <Spinner className="size-4" /> : null}
          {saving ? "Creating…" : "Create Bot"}
          {saving ? null : <ChordHint chord="mod+enter" className={cn("border-primary-foreground/20 bg-primary-foreground/12 text-primary-foreground")} />}
        </Button>
      </ActionBar>
    </form>
  );
}
