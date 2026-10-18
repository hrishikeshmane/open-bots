/**
 * `/bots/new`: pick a starter template (or start blank), then fill the form and create.
 *
 *   /bots/new              the gallery (1–4 pick a template, B starts blank, I imports)
 *   /bots/new/<template>   the form, from a template (chief-of-staff, inbox-triage…)
 *   /bots/new/blank        the form, blank (power users go straight here)
 */
import {
  appName,
  botsNamed,
  BOT_TEMPLATES,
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
import { Kbd } from "@open-bots/bot-ui/components/kbd";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ArrowLeftIcon, FileUpIcon, PlusIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { CREATED_WITH } from "../../app/version";
import { launcherControlClient } from "../../connection/control";
import { usePrefs } from "../../lib/prefs";
import { PHONE_HIT, PHONE_TAP } from "../connection/ui";
import { BotAvatar } from "./Avatar";
import { BotForm, FormSection } from "./BotForm";
import { createBot, useBotDirectory } from "../../lib/bots";
import { ActionBar, ChordHint, ConnectorList, DirectoryGate, HiddenCharsAlert, isSubmitChord, RoutineList, sameNameHint } from "./parts";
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

/** The four starters and "Start blank": one keystroke each. */
function TemplateGallery() {
  const navigate = useNavigate();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const choose = (template: BotTemplate | null) => navigate({ to: `/bots/new/${template?.id ?? "blank"}` });

  useEffect(() => {
    refs.current[0]?.focus();
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      const index = Number(event.key) - 1;
      if (Number.isInteger(index) && index >= 0 && index < BOT_TEMPLATES.length) {
        event.preventDefault();
        choose(BOT_TEMPLATES[index]!);
      } else if (event.key.toLowerCase() === "b") {
        event.preventDefault();
        choose(null);
      } else if (event.key.toLowerCase() === "i") {
        event.preventDefault();
        void navigate({ to: "/bots/import" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // choose/navigate are stable for the page's life.
  }, []);

  const count = BOT_TEMPLATES.length + 1;
  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const columns = window.matchMedia("(min-width: 640px)").matches ? 2 : 1;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    refs.current[Math.min(count - 1, Math.max(0, index + step))]?.focus();
  };

  return (
    <div className="grid gap-4" data-testid="template-gallery">
      <div className="px-1">
        <h2 className="text-[15px] font-semibold text-strong">Start from a template</h2>
        <p className="text-[13px] text-muted-foreground">
          Persona, starter routines (paused) and the apps it works best with. Edit anything before you create it.
        </p>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {BOT_TEMPLATES.map((template, index) => (
          <button
            className="group grid grid-cols-[52px_minmax(0,1fr)] items-start gap-3 rounded-xl border border-border-soft bg-surface p-3.5 text-left shadow-card outline-none transition-[box-shadow,background-color] hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring max-md:p-4"
            data-testid={`template-${template.id}`}
            key={template.id}
            onClick={() => choose(template)}
            onKeyDown={onKeyDown(index)}
            ref={(element) => {
              refs.current[index] = element;
            }}
            type="button"
          >
            {/* A tile in the Bot's own tint: meeting a teammate, not picking a setting. */}
            <span className="grid size-13 place-items-center rounded-2xl bg-bot-tint" style={{ "--bot": template.avatar.color } as CSSProperties}>
              <BotAvatar color={template.avatar.color} shape={template.avatar.shape} size={38} />
            </span>
            <span className="grid min-w-0 gap-1">
              <span className="flex items-center gap-2">
                <span className="truncate text-[14px] font-semibold text-strong max-md:text-[16px]">{template.name}</span>
                <Kbd className="ms-auto hidden sm:inline-flex">{index + 1}</Kbd>
              </span>
              <span className="text-[13px] leading-snug text-muted-foreground">{template.tagline}</span>
              <span className="mt-1 text-xs text-muted-foreground">
                {template.starterRoutines.length} routine{template.starterRoutines.length === 1 ? "" : "s"} · {template.requiredConnectors.map((connector) => appName(connector.app)).join(", ") || "no apps"}
              </span>
            </span>
          </button>
        ))}
        <button
          className="grid grid-cols-[52px_minmax(0,1fr)] items-center gap-3 rounded-xl border border-dashed border-border bg-transparent p-3.5 text-left outline-none transition-colors hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring max-md:p-4 sm:col-span-2"
          data-testid="template-blank"
          onClick={() => choose(null)}
          onKeyDown={onKeyDown(BOT_TEMPLATES.length)}
          ref={(element) => {
            refs.current[BOT_TEMPLATES.length] = element;
          }}
          type="button"
        >
          <span className="grid size-13 place-items-center rounded-2xl bg-control text-muted-foreground">
            <PlusIcon className="size-5" />
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="grid min-w-0">
              <span className="text-[14px] font-semibold text-strong max-md:text-[16px]">Start blank</span>
              <span className="text-[13px] text-muted-foreground">Name, persona and model; nothing else.</span>
            </span>
            <Kbd className="ms-auto hidden sm:inline-flex">B</Kbd>
          </span>
        </button>
      </div>
      <p className="px-1 text-xs text-faint">
        Have a file? <Kbd>I</Kbd> imports an <code className="font-mono">.openbots.json</code>.
      </p>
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
      // A template that suggests apps gets an optional "Connect apps" step (features/connectors; Skip goes to the chat).
      void navigate({ to: (props.template?.requiredConnectors.length ?? 0) > 0 ? `/bots/${result.value.slug}/apps?setup=1` : `/bots/${result.value.slug}` });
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
        draft={draft}
        issues={shownIssues}
        modelNote={providers.unavailableNote(draft.model) ?? (sameModel(draft.model, providers.defaultModel) ? providers.defaultNote : null)}
        nameHint={sameNameHint(botsNamed(draft.name, directory.records))}
        onChange={update}
        comingLater={providers.comingLater}
        provenModels={providers.proven}
        providers={providers.choices}
        sections={sectionsInUse(directory.records)}
      />
      {props.template ? (
        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          <FormSection title="Starts with">
            <RoutineList routines={props.template.starterRoutines} />
          </FormSection>
          <FormSection title="Works best with">
            <ConnectorList connectors={props.template.requiredConnectors} note="Suggestions only: after you create it, you can give it these apps (or skip). Nothing is connected now." />
          </FormSection>
        </div>
      ) : null}
      <FormSection className="mt-6" testId="bot-intro" title="First chat">
        <label className="flex items-center gap-3 text-[13px] max-md:min-h-11 max-md:text-[15px]">
          <Switch checked={skipIntro} className={PHONE_HIT} data-testid="skip-intro" onCheckedChange={setSkipIntro} />
          <span className="shrink-0 font-medium text-strong">Skip intro</span>
          <span className="text-muted-foreground" data-testid="skip-intro-note">
            {skipIntro ? "Its chat opens empty." : "When you first open its chat, it sums up its role and apps and asks you 2–3 questions."}
          </span>
        </label>
      </FormSection>
      {providers.choices.length === 0 ? (
        <p className="mt-4 text-[13px] text-warning-foreground" data-testid="no-provider">
          No provider can run Bots on this server yet: log in to the bots instance (claude-bots) and reload.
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
