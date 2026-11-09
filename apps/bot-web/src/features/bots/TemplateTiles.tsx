/**
 * New Bot's templates (v0.7 §0: OpenBot is the first-run path; templates live here): a tap on a row
 * opens its preview (what it makes: the Bot, its paused routines, its apps, its intro) and Create
 * there makes the Bot with the template's defaults and opens its chat. "Customize" opens the form.
 * A taken name becomes "Name 2" and the toast offers Undo (a clean delete).
 * The model it will run on is a chip above the rows (the Settings default, else the server's), one
 * tap to change; the Bot and its intro run on what the chip showed (QA alpha.13 P2).
 */
import { APPROVAL_PROMISE, BOT_TEMPLATES, describeSchedule, draftFromTemplate, freeBotName, appName, planNewBot, suggestAvatar, templateOutcome, type BotTemplate } from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuRadioItemIndicator, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { SettingsGroup } from "@open-bots/bot-ui/components/SettingsGroup";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { toast } from "~/lib/toast";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { BOTS_PROVIDER_INSTANCE_ID, type ModelRef } from "@open-bots/t3-adapter";
import { ChevronDownIcon, EllipsisIcon, MessageCircleIcon, PlugIcon, Repeat2Icon, ShieldCheckIcon, SlidersHorizontalIcon, SparklesIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { CREATED_WITH } from "../../app/version";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { createBot, deleteBot, knownBotRoots, lastBotRecord, refreshBotDirectory, useBotDirectory } from "../../lib/bots";
import { usePrefs } from "../../lib/prefs";
import { BotAvatar } from "./Avatar";
import { useBotProviderChoices, type BotProviderChoices, type ProviderChoice } from "./providers";
import { errorSentence } from "../../lib/errorSentence";

/** The providers a tap may create on now: ready, and the bots instance only once T3 verified it. */
export function oneTapChoices(providers: BotProviderChoices): ReadonlyArray<ProviderChoice> {
  return providers.choices.filter((choice) => choice.ready && (choice.instanceId !== BOTS_PROVIDER_INSTANCE_ID || providers.botsReady));
}

/** "Sonnet 5.5": the model's name as its provider lists it, else its slug. */
export function modelName(choices: ReadonlyArray<ProviderChoice>, model: ModelRef): string {
  return choices.find((choice) => choice.instanceId === model.instanceId)?.models.find((candidate) => candidate.slug === model.model)?.name ?? model.model;
}

/** Creates a Bot from a template in one call; `busy` names the template while it runs. */
export function useOneTapCreate() {
  const navigate = useNavigate();
  const directory = useBotDirectory();
  const prefs = usePrefs();
  const providers = useBotProviderChoices(directory.environmentId);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The chip's pick for this sheet; the default (Settings', else the server's) until one is made.
  const [picked, setPicked] = useState<ModelRef | null>(null);
  const choices = oneTapChoices(providers);
  const pickedReady = picked !== null && choices.some((choice) => choice.instanceId === picked.instanceId && choice.models.some((candidate) => candidate.slug === picked.model));
  const model = pickedReady ? picked : providers.defaultModel;
  const ready = model !== null && directory.environmentId !== null && directory.root !== null;
  const create = async (template: BotTemplate, options: { readonly onCreated?: (slug: string) => void } = {}) => {
    const control = launcherControlClient();
    if (busy !== null || !ready || control === null || model === null || directory.environmentId === null || directory.root === null) return;
    setBusy(template.id);
    setError(null);
    try {
      const usedColors = directory.records.flatMap((record) => (record.spec ? [record.spec.avatar.color] : []));
      const name = freeBotName(template.name, directory.records);
      const draft = { ...draftFromTemplate(template, { model, avatar: suggestAvatar(template.name, usedColors) }), name };
      const plan = planNewBot({
        draft,
        template,
        context: { root: directory.root, taken: directory.taken, now: new Date().toISOString(), createdWith: CREATED_WITH, driver: providers.driverOf(draft.model.instanceId) },
      });
      const result = await createBot({ environmentId: directory.environmentId, control, plan, intro: prefs.newBotIntro });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const slug = result.value.slug;
      const environmentId = directory.environmentId;
      options.onCreated?.(slug);
      // Straight into its chat: a Bot that needs an app asks there (the connect-app card), no Apps detour.
      void navigate({ to: `/bots/${slug}` });
      toast({ title: `Created ${name}`, actionProps: { children: "Undo", onClick: () => void undoCreate(slug, name, environmentId) } });
    } catch (cause) {
      setError(errorSentence(cause));
    } finally {
      setBusy(null);
    }
  };
  /** Undo: the Bot goes the way Delete removes one (chats, routines, folder, state). */
  const undoCreate = async (slug: string, name: string, environmentId: NonNullable<typeof directory.environmentId>) => {
    const control = launcherControlClient();
    if (control === null) return;
    let found = lastBotRecord(slug);
    if (found === null) {
      await refreshBotDirectory(control);
      found = lastBotRecord(slug);
    }
    if (found === null) {
      toast({ type: "error", title: `Couldn't undo: ${name} isn't listed yet`, description: "Delete it from its Edit page." });
      return;
    }
    const result = await deleteBot({ environmentId, control, record: found.record, roots: knownBotRoots(environmentId) ?? [directory.root ?? ""] });
    if (!result.ok) {
      toast({ type: "error", title: `Couldn't undo ${name}`, description: result.error });
      return;
    }
    void navigate({ to: "/" });
    toast({ title: `Removed ${name}` });
  };
  // Loaded, with a provider for Bots but none that can run one now: the Bots aren't signed in (v0.5 QA bug 9).
  const signedOut = providers.loaded && providers.choices.length > 0 && providers.defaultModel === null;
  return { create, busy, error, ready, signedOut, noProvider: providers.loaded && providers.choices.length === 0, instanceId: model?.instanceId ?? null, model, choices, pick: setPicked };
}

/** "Runs on [Sonnet 5.5 ⌄]": the model a tap creates on, a menu of the ready ones to change it. */
function ModelChip(props: { readonly model: ModelRef; readonly choices: ReadonlyArray<ProviderChoice>; readonly onPick: (model: ModelRef) => void; readonly disabled: boolean }) {
  const name = modelName(props.choices, props.model);
  const key = (model: ModelRef) => `${model.instanceId}\u0000${model.model}`;
  const grouped = props.choices.length > 1;
  return (
    <div className="flex items-center gap-1.5 px-3 text-xs text-muted-foreground sm:px-4" data-testid="template-model">
      {"Runs on "}
      <Menu>
        <MenuTrigger
          render={
            <button
              aria-label={`Model: ${name}. Change`}
              className="inline-flex items-center gap-1 rounded-full bg-control px-2 py-0.5 font-medium text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 max-md:-my-2.5 max-md:py-2.5"
              data-instance={props.model.instanceId}
              data-model={props.model.model}
              data-testid="template-model-chip"
              disabled={props.disabled}
              type="button"
            >
              {name}
              <ChevronDownIcon aria-hidden className="size-3 text-muted-foreground" />
            </button>
          }
        />
        <MenuPopup align="start">
          <MenuRadioGroup
            onValueChange={(value: string) => {
              const [instanceId = "", model = ""] = value.split("\u0000");
              props.onPick({ instanceId, model });
            }}
            value={key(props.model)}
          >
            {props.choices.map((choice) => (
              <MenuGroup key={choice.instanceId}>
                {grouped ? <MenuGroupLabel>{choice.label}</MenuGroupLabel> : null}
                {choice.models.map((model) => (
                  <MenuRadioItem data-testid="template-model-option" key={model.slug} value={key({ instanceId: choice.instanceId, model: model.slug })}>
                    <span className="flex items-center justify-between gap-3">
                      {model.name}
                      <MenuRadioItemIndicator />
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuGroup>
            ))}
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}

/** How many templates the compact rows show (Home, the phone home, the setup wizard): the first four. */
export const COMPACT_TEMPLATES = 4;

/**
 * The templates as rows on T3's settings markup (SettingsGroup; a row's title `text-sm
 * font-medium`, lines `text-xs`): the Bot's face, its name, what it does, when it runs and its apps;
 * the whole row opens its preview (Create is there) and Customize is its "⋯". The approval
 * promise is said once, under the rows. `keys`: 1–9 move to a row while the gallery has focus (the New Bot page; the
 * tooltip says so). `templates`: the rows to show (New Bot's search and chips); `compact` (Home, the
 * phone home, the setup wizard): the first four.
 */
export function TemplateTiles(props: {
  readonly keys?: boolean;
  readonly compact?: boolean;
  readonly templates?: ReadonlyArray<BotTemplate>;
  readonly onCreated?: (slug: string) => void;
  readonly autoFocus?: boolean;
}) {
  const oneTap = useOneTapCreate();
  const templates = props.templates ?? (props.compact ? BOT_TEMPLATES.slice(0, COMPACT_TEMPLATES) : BOT_TEMPLATES);
  const count = templates.length;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onCreated = props.onCreated;
  // The template whose preview is open (a tap shows what it makes before anything is made).
  const [preview, setPreview] = useState<BotTemplate | null>(null);
  const intro = usePrefs().newBotIntro;

  useEffect(() => {
    // A ring only for keyboard entry: an autofocus at rest shows none (focusVisible: false).
    if (props.autoFocus) refs.current[0]?.focus({ focusVisible: false } as FocusOptions);
    if (!props.keys) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      if (document.querySelector("[role=dialog],[role=alertdialog]") !== null) return;
      // Only while the gallery has focus (a tile, a chip): a digit pressed anywhere else on the page does nothing.
      if (target === null || target.closest("[data-testid=template-gallery], [data-testid=template-tiles]") === null) return;
      const index = Number(event.key) - 1;
      if (Number.isInteger(index) && index >= 0 && index < Math.min(9, count)) {
        // A digit only moves to its row: Enter or a tap opens its preview (a stray key never makes a Bot).
        event.preventDefault();
        refs.current[index]?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.keys, props.autoFocus, count]);

  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    refs.current[Math.min(count - 1, Math.max(0, index + step))]?.focus();
  };
  const disabled = oneTap.busy !== null || !oneTap.ready;
  // A tap can't create yet: the rows say so by looking it, and one line says what to do.
  const unavailable = oneTap.signedOut || oneTap.noProvider;
  const onSetup = useRouterState({ select: (state) => state.location.pathname === "/welcome" });
  // Creating is the computer's (the New Bot pages are computer-only, LocalOnly.tsx).
  if (useIsPhoneCredential()) {
    return (
      <p className="px-1 text-sm text-muted-foreground" data-testid="template-tiles-phone">
        Create a Bot on your computer; it shows up here.
      </p>
    );
  }

  return (
    <div className="grid min-w-0 gap-2.5" data-instance={oneTap.instanceId ?? undefined} data-testid="template-tiles" data-unavailable={unavailable || undefined}>
      {/* Above the rows, so it is read before a tap. */}
      {unavailable ? (
        <p className="px-3 text-xs text-muted-foreground sm:px-4" data-testid="no-provider">
          {oneTap.noProvider ? "No provider can run Bots here yet: sign your Bots in to Claude first." : "Your Bots aren't signed in yet, so a tap can't make one."}
          {onSetup ? null : (
            <>
              {" "}
              {/* Inline in the line; on a phone its padding makes a 44px tap without a taller line. */}
              <Link className="font-medium text-foreground underline underline-offset-2 max-md:-mx-1.5 max-md:-my-3.5 max-md:px-1.5 max-md:inline-block max-md:py-3.5 max-md:leading-4" data-testid="no-provider-sign-in" to="/welcome">
                Sign in
              </Link>
            </>
          )}
        </p>
      ) : null}
      {unavailable || oneTap.model === null || count === 0 ? null : <ModelChip choices={oneTap.choices} disabled={oneTap.busy !== null} model={oneTap.model} onPick={oneTap.pick} />}
      {count === 0 ? null : (
      <SettingsGroup className="min-w-0">
        {templates.map((template, index) => {
          const busy = oneTap.busy === template.id;
          const outcome = templateOutcome(template);
          return (
            // The whole row is Create (design review r2): a tap makes the Bot; Customize waits in its "⋯".
            <div className="relative flex min-w-0 items-center" data-busy={busy || undefined} data-slot="settings-row" data-testid={`template-${template.id}`} key={template.id}>
              <button
                aria-haspopup="dialog"
                aria-label={`${template.name}: ${outcome.does} When: ${outcome.runs}. Apps: ${outcome.apps}.`}
                className={cn("flex min-w-0 flex-1 items-center gap-3 py-3 ps-3 pe-12 text-start outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed sm:ps-4", unavailable && "opacity-50")}
                data-testid={`template-create-${template.id}`}
                data-tile=""
                disabled={disabled}
                onClick={() => setPreview(template)}
                onKeyDown={onKeyDown(index)}
                ref={(element) => {
                  refs.current[index] = element;
                }}
                // When it runs and which apps it uses: the tooltip and the name, not a third line (calm-ui §1.8, QA MVP).
                data-apps={outcome.apps}
                data-runs={outcome.runs}
                title={`${outcome.runs} · ${outcome.apps}${props.keys && index < 9 ? ` · ${index + 1}` : ""}`}
                type="button"
              >
                <span className="shrink-0">
                  <BotAvatar color={template.avatar.color} shape={template.avatar.shape} size={32} />
                </span>
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="block truncate text-sm font-medium text-foreground">{template.name}</span>
                  <span className="block text-xs leading-normal text-muted-foreground/80" data-testid="template-does">
                    {outcome.does}
                  </span>
                </span>
                {busy ? <Spinner className="size-4 shrink-0" /> : null}
              </button>
              <Menu>
                <MenuTrigger
                  render={
                    <Button aria-label={`More for ${template.name}`} className="absolute end-2 sm:end-3" data-testid={`template-more-${template.id}`} size="icon-sm" variant="ghost">
                      <EllipsisIcon />
                    </Button>
                  }
                />
                <MenuPopup align="end">
                  <MenuItem data-testid={`template-customize-${template.id}`} render={<Link to={`/bots/new/${template.id}`} />}>
                    <SlidersHorizontalIcon /> Customize
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </div>
          );
        })}
      </SettingsGroup>
      )}
      {oneTap.error && preview === null ? (
        <p className="px-3 text-xs text-destructive-foreground sm:px-4" data-testid="template-error" role="alert">
          {oneTap.error}
        </p>
      ) : null}
      <TemplatePreview
        busy={preview !== null && oneTap.busy === preview.id}
        disabled={disabled}
        error={preview !== null ? oneTap.error : null}
        intro={intro}
        modelName={oneTap.model === null ? null : modelName(oneTap.choices, oneTap.model)}
        onClose={() => setPreview(null)}
        onCreate={(template) => void oneTap.create(template, { onCreated: (slug) => { setPreview(null); onCreated?.(slug); } })}
        template={preview}
      />
      {/* The promise, once: true of every Bot, so not on every row. */}
      {unavailable ? null : (
        <p className="flex items-start gap-1.5 px-3 text-xs text-muted-foreground sm:px-4" data-testid="template-promise">
          <ShieldCheckIcon aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>
            <span data-testid="template-waits">{APPROVAL_PROMISE}</span> Routines start paused, with no apps until you give some.
          </span>
        </p>
      )}
    </div>
  );
}

/**
 * A template's preview before it is made (v0.7 §0): what Create makes, in plain lines (the Bot and
 * its chat, each starter routine with its time, paused; the apps it works best with, none connected;
 * its intro), then Create, Customize or Cancel. T3's Dialog parts.
 */
function TemplatePreview(props: {
  readonly template: BotTemplate | null;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly error: string | null;
  readonly intro: boolean;
  readonly modelName: string | null;
  readonly onCreate: (template: BotTemplate) => void;
  readonly onClose: () => void;
}) {
  // The last template shown stays while the popup closes (its exit animates over the same words).
  const [shown, setShown] = useState<BotTemplate | null>(props.template);
  useEffect(() => {
    if (props.template !== null) setShown(props.template);
  }, [props.template]);
  const template = props.template ?? shown;
  const apps = template?.requiredConnectors.map((connector) => appName(connector.app)) ?? [];
  return (
    <Dialog onOpenChange={(open) => (open || props.busy ? undefined : props.onClose())} open={props.template !== null}>
      <DialogPopup data-testid="template-preview">
        {template === null ? null : (
          <>
            <DialogHeader>
              <div className="flex items-center gap-3">
                <BotAvatar color={template.avatar.color} shape={template.avatar.shape} size={40} />
                <div className="min-w-0">
                  <DialogTitle>{template.name}</DialogTitle>
                  <DialogDescription>{template.tagline}</DialogDescription>
                </div>
              </div>
            </DialogHeader>
            <DialogPanel>
              <ul className="grid gap-3 text-sm text-foreground" data-testid="template-preview-list">
                <li className="flex gap-2.5">
                  <MessageCircleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span>
                    {template.name} with its own chat and memory{props.modelName ? `, on ${props.modelName}` : ""}.
                  </span>
                </li>
                {template.starterRoutines.length > 0 ? (
                  <li className="flex gap-2.5" data-testid="template-preview-routines">
                    <Repeat2Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span className="grid gap-0.5">
                      <span>
                        {template.starterRoutines.length === 1 ? "1 routine" : `${template.starterRoutines.length} routines`}, paused until you turn them on:
                      </span>
                      {template.starterRoutines.map((routine) => (
                        <span className="text-muted-foreground" key={routine.id}>
                          {routine.title} · {describeSchedule(routine.schedule)}
                        </span>
                      ))}
                    </span>
                  </li>
                ) : null}
                <li className="flex gap-2.5">
                  <PlugIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span>{apps.length === 0 ? "No apps. You can give it some later." : `Works best with ${apps.join(", ")}. Nothing is connected until you say so.`}</span>
                </li>
                {props.intro ? (
                  <li className="flex gap-2.5">
                    <SparklesIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span>It says hello in its chat and asks a few questions.</span>
                  </li>
                ) : null}
              </ul>
              {props.error ? (
                <p className="mt-3 text-sm text-destructive-foreground" data-testid="template-error" role="alert">
                  {props.error}
                </p>
              ) : null}
            </DialogPanel>
            <DialogFooter>
              <DialogClose render={<Button className="max-md:h-11" disabled={props.busy} variant="ghost" />}>Cancel</DialogClose>
              <Button className="max-md:h-11" data-testid="template-preview-customize" disabled={props.busy} render={<Link to={`/bots/new/${template.id}`} />} variant="outline">
                Customize
              </Button>
              <Button className="max-md:h-11" data-testid="template-preview-create" disabled={props.busy || props.disabled} onClick={() => props.onCreate(template)}>
                {props.busy ? <Spinner className="size-4" /> : null}
                {props.busy ? "Creating…" : `Create ${template.name}`}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}
