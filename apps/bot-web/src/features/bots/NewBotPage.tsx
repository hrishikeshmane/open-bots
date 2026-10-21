/**
 * `/bots/new`: one tap on a template creates the Bot (simplify-v04 change 8); Customize opens the form.
 *
 *   /bots/new              the gallery: a search and category chips over the template rows (a tile or
 *                          1–9 creates, / searches, B starts blank, I imports, D describes; New room once
 *                          there are two Bots)
 *   /bots/new/describe     Describe a Bot: one model turn drafts it into the import preview (bot-kit describe.ts)
 *   /bots/new/<template>   the form, from a template (chief-of-staff, inbox-triage…): short, the rest under More options
 *   /bots/new/blank        the form, blank (power users go straight here)
 */
import {
  appName,
  botsNamed,
  catalogCategories,
  searchTemplates,
  type TemplateCategory,
  draftFromTemplate,
  findTemplate,
  hiddenInDraft,
  PlanError,
  planNewBot,
  sectionsInUse,
  suggestAvatar,
  validateDraft,
  withoutHiddenChars,
  type BotDraft,
  type BotTemplate,
} from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@open-bots/bot-ui/components/input-group";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { SettingsSection } from "@open-bots/bot-ui/components/settingsLayout";
import { WorkspacePageContainer } from "@open-bots/bot-ui/components/WorkspacePageContainer";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { MIN_ROOM_BOTS } from "@open-bots/bot-kit/rooms";
import { ArrowLeftIcon, ChevronRightIcon, FileUpIcon, PlusIcon, SearchIcon, SparklesIcon, UsersIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { PageHeader } from "../../app/shell/PageHeader";
import { CREATED_WITH } from "../../app/version";
import { launcherControlClient } from "../../connection/control";
import { usePrefs } from "../../lib/prefs";
import { PHONE_HIT, PHONE_TAP } from "../connection/ui";
import { BotForm, FormRow, FormSection } from "./BotForm";
import { createBot, useBotDirectory } from "../../lib/bots";
import { ActionBar, ChordHint, DirectoryGate, HiddenCharsAlert, isSubmitChord, sameNameHint } from "./parts";
import { DescribeBot } from "./DescribeBot";
import { TemplateTiles } from "./TemplateTiles";
import { sameModel, useBotProviderChoices } from "./providers";

export function NewBotPage() {
  const { template: start } = useParams({ strict: false }) as { template?: string };
  const template = findTemplate(start);
  const directory = useBotDirectory();
  const describing = start === "describe";
  const showForm = template !== undefined || start === "blank";
  return (
    <>
      <PageHeader
        actions={
          <Button className={PHONE_TAP} render={<Link to="/bots/import" />} size="sm" variant="ghost">
            <FileUpIcon /> Import
          </Button>
        }
        noDetailsToggle
        subtitle={showForm ? (template ? `From the ${template.name} template` : "Blank") : describing ? "Describe it" : undefined}
        title="New Bot"
      />
      {/* T3's page container (WorkspacePageContainer), scrolling under the header. */}
      <div className="topbar-scroll-fade min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <WorkspacePageContainer>
          <DirectoryGate directory={directory}>
            {describing ? <DescribeBot /> : showForm ? <NewBotForm key={template?.id ?? "blank"} template={template} /> : <TemplateGallery />}
          </DirectoryGate>
        </WorkspacePageContainer>
      </div>
    </>
  );
}

/** The catalog (a search, category chips, one tap per template), "Start blank" (B) and "Describe" (D); I imports. */
function TemplateGallery() {
  const navigate = useNavigate();
  const visibleBots = useBotDirectory().records.filter((record) => record.state?.placement.hidden !== true).length;
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<TemplateCategory | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => searchTemplates(query, category), [query, category]);
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      if (event.key === "/") {
        event.preventDefault();
        search.current?.focus();
      } else if (event.key.toLowerCase() === "d") {
        event.preventDefault();
        void navigate({ to: "/bots/new/describe" });
      } else if (event.key.toLowerCase() === "b") {
        event.preventDefault();
        void navigate({ to: "/bots/new/blank" });
      } else if (event.key.toLowerCase() === "i") {
        event.preventDefault();
        void navigate({ to: "/bots/import" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // navigate is stable for the page's life.
  }, []);

  return (
    <div className="grid min-w-0 gap-8" data-testid="template-gallery">
      {/* T3's settings layout: a section title over one group of rows (the tiles are those rows). */}
      <SettingsSection title="Start from a template" variant="plain">
        <div className="grid min-w-0 gap-3">
          {/* Connect apps' search (T3's InputGroup) and the routine dialog's chips (T3's ToggleGroup). */}
          <InputGroup className="rounded-full">
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Search templates"
              data-testid="template-search"
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && query !== "") {
                  event.preventDefault();
                  setQuery("");
                }
              }}
              placeholder="Search templates"
              ref={search}
              value={query}
            />
          </InputGroup>
          <ToggleGroup
            aria-label="Category"
            className="flex-wrap"
            data-testid="template-categories"
            onValueChange={(value) => {
              const next = value[0];
              setCategory(next === undefined || next === "all" ? null : (next as TemplateCategory));
            }}
            value={[category ?? "all"]}
            variant="default"
          >
            {(["all", ...catalogCategories()] as const).map((chip) => (
              <Toggle className="h-7 rounded-full px-3 text-xs max-md:h-9 max-md:px-3.5" data-testid={`template-category-${chip}`} key={chip} value={chip}>
                {chip === "all" ? "All" : chip}
              </Toggle>
            ))}
          </ToggleGroup>
          <TemplateTiles autoFocus keys templates={shown} />
          {shown.length === 0 ? (
            <p className="px-3 text-sm text-muted-foreground sm:px-4" data-testid="template-none">
              No template matches.{" "}
              <Link className="font-medium text-foreground underline underline-offset-2" data-testid="template-none-describe" to="/bots/new/describe">
                Describe the Bot you want
              </Link>
            </p>
          ) : null}
        </div>
      </SettingsSection>
      <SettingsSection title="Or start your own">
        <OwnRow description="Name, persona and model; nothing else." icon={<PlusIcon />} testId="template-blank" title="Start blank" titleHint="Start blank (B)" to="/bots/new/blank" />
        {/* The quiet way into New room besides ⌘K (v0.5 QA design note): where you go to make
            something, and only once there are Bots enough for one. Nothing on the resting screens. */}
        {visibleBots >= MIN_ROOM_BOTS ? <OwnRow description="Two to four of your Bots in one conversation." icon={<UsersIcon />} testId="template-new-room" title="New room" to="/rooms/new" /> : null}
        <OwnRow description="Say what it should do; you check the draft before it's created." icon={<SparklesIcon />} testId="template-describe" title="Describe the Bot you want" titleHint="Describe the Bot you want (D)" to="/bots/new/describe" />
      </SettingsSection>
    </div>
  );
}

/** A row that opens a page: T3's SettingsRow type, the whole row the link. */
function OwnRow(props: { readonly title: string; readonly description: string; readonly icon: ReactNode; readonly testId: string; readonly to: string; readonly titleHint?: string }) {
  return (
    <Link
      className="flex min-w-0 items-center gap-3 px-3 py-3 text-left outline-none transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4"
      data-testid={props.testId}
      title={props.titleHint}
      to={props.to}
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-control text-muted-foreground [&_svg]:size-4">{props.icon}</span>
      <span className="min-w-0 flex-1 space-y-1">
        <span className="block text-sm font-medium text-foreground">{props.title}</span>
        <span className="block text-xs leading-normal text-muted-foreground/80">{props.description}</span>
      </span>
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}

function NewBotForm(props: { readonly template: BotTemplate | undefined }) {
  const navigate = useNavigate();
  const directory = useBotDirectory();
  const prefs = usePrefs();
  const providers = useBotProviderChoices(directory.environmentId);
  const usedColors = useMemo(() => directory.records.flatMap((record) => (record.spec ? [record.spec.avatar.color] : [])), [directory.records]);
  const [draft, setDraft] = useState<BotDraft>(() =>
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
  const [avatarTouched, setAvatarTouched] = useState(props.template !== undefined);
  // The creation intro (bot-kit intro.ts); Settings › New Bots sets the default.
  const [skipIntro, setSkipIntro] = useState(() => !prefs.newBotIntro);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const issues = useMemo(() => validateDraft(draft), [draft]);
  const hiddenFields = useMemo(() => hiddenInDraft(draft), [draft]);
  // An empty name only counts once someone tries to create.
  const { name: _nameIssue, ...withoutName } = issues;
  const shownIssues = submitted ? issues : withoutName;

  const update = (patch: Partial<BotDraft>) => {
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
      const result = await createBot({ environmentId: directory.environmentId, control, plan, intro: !skipIntro });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      // Straight into its chat (simplify-v04 change 8): a Bot that needs an app asks there, with the connect-app card.
      void navigate({ to: `/bots/${result.value.slug}` });
    } catch (cause) {
      setError(cause instanceof PlanError ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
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
        comingLater={providers.comingLater}
        draft={draft}
        fold
        issues={shownIssues}
        modelNote={providers.unavailableNote(draft.model) ?? (sameModel(draft.model, providers.defaultModel) ? providers.defaultNote : null)}
        moreOptions={
          <FormSection testId="bot-intro" title="First chat">
            <FormRow
              control={<Switch aria-label="Skip intro" checked={skipIntro} className={PHONE_HIT} data-testid="skip-intro" onCheckedChange={setSkipIntro} />}
              description={<span data-testid="skip-intro-note">{skipIntro ? "Its chat opens empty." : "It sums up its role and asks you 2–3 questions."}</span>}
              label
              title="Skip intro"
            />
          </FormSection>
        }
        nameHint={sameNameHint(botsNamed(draft.name, directory.records))}
        onChange={update}
        provenModels={providers.proven}
        providers={providers.choices}
        sections={sectionsInUse(directory.records)}
      />
      {props.template ? (
        <p className="mt-4 px-3 text-xs text-muted-foreground sm:px-4" data-testid="template-starts-with">
          Starts with {props.template.starterRoutines.length} routine{props.template.starterRoutines.length === 1 ? "" : "s"}, paused
          {props.template.requiredConnectors.length > 0 ? ` · works best with ${props.template.requiredConnectors.map((connector) => appName(connector.app)).join(", ")}; nothing is connected now` : ""}.
        </p>
      ) : null}
      {providers.choices.length === 0 ? (
        <p className="mt-4 px-3 text-xs text-warning-foreground sm:px-4" data-testid="no-provider">
          No provider can run Bots here yet: sign your Bots in to Claude, then reload.
        </p>
      ) : null}
      <ActionBar
        className="-mx-5 px-5 sm:-mx-6 sm:px-6"
        error={error}
        start={
          <Button className={PHONE_TAP} render={<Link to="/bots/new" />} size="sm" variant="ghost">
            <ArrowLeftIcon /> Templates
          </Button>
        }
      >
        <Button className={PHONE_TAP} data-testid="create-bot" disabled={saving || providers.choices.length === 0} type="submit">
          {saving ? <Spinner className="size-4" /> : null}
          {saving ? "Creating…" : "Create Bot"}
          {saving ? null : <ChordHint chord="mod+enter" className={cn("border-primary-foreground/20 bg-primary-foreground/12 text-primary-foreground")} />}
        </Button>
      </ActionBar>
    </form>
  );
}
