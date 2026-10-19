/**
 * `/bots/new`: one tap on a template creates the Bot (simplify-v04 change 8); Customize opens the form.
 *
 *   /bots/new              the gallery (a tile or 1–4 creates, B starts blank, I imports; New room once
 *                          there are two Bots)
 *   /bots/new/<template>   the form, from a template (chief-of-staff, inbox-triage…): short, the rest under More options
 *   /bots/new/blank        the form, blank (power users go straight here)
 */
import {
  appName,
  botsNamed,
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
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { MIN_ROOM_BOTS } from "@open-bots/bot-kit/rooms";
import { ArrowLeftIcon, FileUpIcon, PlusIcon, UsersIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { CREATED_WITH } from "../../app/version";
import { launcherControlClient } from "../../connection/control";
import { usePrefs } from "../../lib/prefs";
import { PHONE_HIT, PHONE_TAP } from "../connection/ui";
import { BotForm, FormSection } from "./BotForm";
import { createBot, useBotDirectory } from "../../lib/bots";
import { ActionBar, ChordHint, DirectoryGate, HiddenCharsAlert, isSubmitChord, sameNameHint } from "./parts";
import { TemplateTiles } from "./TemplateTiles";
import { sameModel, useBotProviderChoices } from "./providers";

export function NewBotPage() {
  const { template: start } = useParams({ strict: false }) as { template?: string };
  const template = findTemplate(start);
  const directory = useBotDirectory();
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
        subtitle={showForm ? (template ? `From the ${template.name} template` : "Blank") : undefined}
        title="New Bot"
      />
      <PageBody className="max-w-3xl">
        <DirectoryGate directory={directory}>
          {showForm ? <NewBotForm key={template?.id ?? "blank"} template={template} /> : <TemplateGallery />}
        </DirectoryGate>
      </PageBody>
    </>
  );
}

/** The four templates, one tap each, and "Start blank" (B); I imports. */
function TemplateGallery() {
  const navigate = useNavigate();
  const visibleBots = useBotDirectory().records.filter((record) => record.state?.placement.hidden !== true).length;
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      if (event.key.toLowerCase() === "b") {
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
    <div className="grid gap-4" data-testid="template-gallery">
      <div className="px-1">
        <h2 className="text-[15px] font-semibold text-strong max-md:text-[17px]">Start from a template</h2>
        <p className="text-[13px] text-muted-foreground max-md:text-[15px]">One tap creates it and opens its chat.</p>
      </div>
      <TemplateTiles autoFocus keys />
      <Link
        className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-3 rounded-xl border border-dashed border-border p-3 text-left outline-none transition-colors hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring max-md:p-3.5"
        data-testid="template-blank"
        title="Start blank (B)"
        to="/bots/new/blank"
      >
        <span className="grid size-11 place-items-center rounded-xl bg-control text-muted-foreground">
          <PlusIcon className="size-5" />
        </span>
        <span className="grid min-w-0">
          <span className="text-[14px] font-semibold text-strong max-md:text-[16px]">Start blank</span>
          <span className="text-[13px] text-muted-foreground max-md:text-[14px]">Name, persona and model; nothing else.</span>
        </span>
      </Link>
      {/* The quiet way into New room besides ⌘K (v0.5 QA design note): where you go to make
          something, and only once there are Bots enough for one. Nothing on the resting screens. */}
      {visibleBots >= MIN_ROOM_BOTS ? (
        <Link
          className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-3 rounded-xl border border-dashed border-border p-3 text-left outline-none transition-colors hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring max-md:p-3.5"
          data-testid="template-new-room"
          to="/rooms/new"
        >
          <span className="grid size-11 place-items-center rounded-xl bg-control text-muted-foreground">
            <UsersIcon className="size-5" />
          </span>
          <span className="grid min-w-0">
            <span className="text-[14px] font-semibold text-strong max-md:text-[16px]">New room</span>
            <span className="text-[13px] text-muted-foreground max-md:text-[14px]">Two to four of your Bots in one conversation.</span>
          </span>
        </Link>
      ) : null}
    </div>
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
            <label className="flex items-center gap-3 text-[13px] max-md:min-h-11 max-md:text-[15px]">
              <Switch checked={skipIntro} className={PHONE_HIT} data-testid="skip-intro" onCheckedChange={setSkipIntro} />
              <span className="shrink-0 font-medium text-strong">Skip intro</span>
              <span className="text-muted-foreground" data-testid="skip-intro-note">
                {skipIntro ? "Its chat opens empty." : "When you first open its chat, it sums up its role and apps and asks you 2–3 questions."}
              </span>
            </label>
          </FormSection>
        }
        nameHint={sameNameHint(botsNamed(draft.name, directory.records))}
        onChange={update}
        provenModels={providers.proven}
        providers={providers.choices}
        sections={sectionsInUse(directory.records)}
      />
      {props.template ? (
        <p className="mt-4 px-1 text-[13px] text-muted-foreground max-md:text-[14px]" data-testid="template-starts-with">
          Starts with {props.template.starterRoutines.length} routine{props.template.starterRoutines.length === 1 ? "" : "s"}, paused
          {props.template.requiredConnectors.length > 0 ? ` · works best with ${props.template.requiredConnectors.map((connector) => appName(connector.app)).join(", ")}; nothing is connected now` : ""}.
        </p>
      ) : null}
      {providers.choices.length === 0 ? (
        <p className="mt-4 text-[13px] text-warning-foreground" data-testid="no-provider">
          No provider can run Bots here yet: sign your Bots in to Claude, then reload.
        </p>
      ) : null}
      <ActionBar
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
