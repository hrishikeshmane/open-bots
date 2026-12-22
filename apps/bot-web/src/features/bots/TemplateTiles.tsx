/**
 * New Bot's templates (v0.7 §0: OpenBot is the first-run path; templates live here): a tap on a row
 * opens its preview (what it makes: the Bot, its paused routines, its apps, its intro) and Create
 * there makes the Bot with the template's defaults and opens its chat. "Customize" opens the form.
 * A taken name becomes "Name 2", which the preview says before Create (the form's twin check,
 * `botsNamed`), and the toast offers Undo (a clean delete).
 * The model it will run on is a chip above the rows (the Settings default, else the server's), one
 * tap to change; the Bot and its intro run on what the chip showed (QA alpha.13 P2).
 */
import { BOT_TEMPLATES, botsNamed, describeSchedule, draftFromTemplate, freeBotName, appName, planNewBot, suggestAvatar, templateOutcome, type BotTemplate, type NamedRecord } from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Menu, MenuGroup, MenuGroupLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuRadioItemIndicator, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { SettingsGroup } from "@open-bots/bot-ui/components/SettingsGroup";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { toast } from "~/lib/toast";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { BOTS_PROVIDER_INSTANCE_ID, type ModelRef } from "@open-bots/t3-adapter";
import { ChevronDownIcon, MessageCircleIcon, PlugIcon, Repeat2Icon, ShieldCheckIcon, SparklesIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { botPath } from "../../app/shell/selection";

import { CREATED_WITH } from "../../app/version";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { createBot, deleteBot, knownBotRoots, lastBotRecord, refreshBotDirectory, useBotDirectory } from "../../lib/bots";
import { knownName } from "../../lib/bots/knownNames";
import { usePrefs } from "../../lib/prefs";
import { BotAvatar } from "./Avatar";
import { useBotProviderChoices, type BotProviderChoices, type ProviderChoice } from "./providers";
import { errorSentence } from "../../lib/errorSentence";
import type { PreviewStep } from "./previewStep";
import { RoomRefusalLink } from "./DeleteUnusedBotLink";
import { handNewBotTheTyping } from "./newBotChat";

/** A touch screen: focusing a field there opens the keyboard over what it filters. */
const coarsePointer = () => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

/** The providers a tap may create on now: ready, and the bots instance only once T3 verified it. */
export function oneTapChoices(providers: BotProviderChoices): ReadonlyArray<ProviderChoice> {
  return providers.choices.filter((choice) => choice.ready && (choice.instanceId !== BOTS_PROVIDER_INSTANCE_ID || providers.botsReady));
}

/** "Sonnet 5.5": the model's name as its provider lists it, else its slug. */
export function modelName(choices: ReadonlyArray<ProviderChoice>, model: ModelRef): string {
  return choices.find((choice) => choice.instanceId === model.instanceId)?.models.find((candidate) => candidate.slug === model.model)?.name ?? model.model;
}

/**
 * The name a tap on `template` makes, and the Bots that already read like it: the template's name,
 * else "Name 2", "Name 3"… (bot-kit `freeBotName`, the form's `botsNamed` comparison). A Bot whose
 * bot.json isn't read yet counts by the name this browser last showed for it.
 */
export function templateBotName(template: Pick<BotTemplate, "name">, records: ReadonlyArray<NamedRecord>): { readonly name: string; readonly twins: ReadonlyArray<string> } {
  const named = records.map((record): NamedRecord => {
    if (record.spec !== null) return record;
    const known = knownName(record.slug);
    return { slug: record.slug, spec: known === null ? null : { name: known } };
  });
  return { name: freeBotName(template.name, named), twins: botsNamed(template.name, named) };
}

/** Creates a Bot from a template in one call; `busy` names the template while it runs. */
export function useOneTapCreate() {
  const navigate = useNavigate();
  const directory = useBotDirectory();
  const prefs = usePrefs();
  const providers = useBotProviderChoices(directory.environmentId);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A refusal for room: its words get the link to a Bot to delete (./DeleteUnusedBotLink).
  const [refusal, setRefusal] = useState<string | null>(null);
  // The chip's pick for this sheet; the default (Settings', else the server's) until one is made.
  const [picked, setPicked] = useState<ModelRef | null>(null);
  const choices = oneTapChoices(providers);
  const pickedReady = picked !== null && choices.some((choice) => choice.instanceId === picked.instanceId && choice.models.some((candidate) => candidate.slug === picked.model));
  const model = pickedReady ? picked : providers.defaultModel;
  const ready = model !== null && directory.environmentId !== null && directory.root !== null;
  /** `replace`: the new chat takes this entry's place (a preview's own entry, ./previewStep). */
  const create = async (template: BotTemplate, options: { readonly onCreated?: (slug: string) => void; readonly replace?: boolean } = {}) => {
    const control = launcherControlClient();
    if (busy !== null || !ready || control === null || model === null || directory.environmentId === null || directory.root === null) return;
    setBusy(template.id);
    setError(null);
    setRefusal(null);
    try {
      const usedColors = directory.records.flatMap((record) => (record.spec ? [record.spec.avatar.color] : []));
      const { name } = templateBotName(template, directory.records);
      const draft = { ...draftFromTemplate(template, { model, avatar: suggestAvatar(template.name, usedColors) }), name };
      const plan = planNewBot({
        draft,
        template,
        context: { root: directory.root, taken: directory.taken, now: new Date().toISOString(), createdWith: CREATED_WITH, driver: providers.driverOf(draft.model.instanceId) },
      });
      const result = await createBot({ environmentId: directory.environmentId, control, plan, intro: prefs.newBotIntro });
      if (!result.ok) {
        setError(result.error);
        setRefusal(result.code ?? null);
        return;
      }
      const slug = result.value.slug;
      const environmentId = directory.environmentId;
      options.onCreated?.(slug);
      handNewBotTheTyping(environmentId, result.value);
      // Straight into its chat: a Bot that needs an app asks there (the connect-app card), no Apps detour.
      void navigate({ to: botPath(slug), replace: options.replace === true });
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
  const nameFor = (template: BotTemplate) => templateBotName(template, directory.records);
  return { create, nameFor, busy, error, refusal, ready, signedOut, noProvider: providers.loaded && providers.choices.length === 0, instanceId: model?.instanceId ?? null, model, choices, pick: (next: ModelRef) => setPicked(providers.withStartingEffort(next)) };
}

/** "Runs on [Sonnet 5.5 ⌄]": the model a tap creates on, a menu of the ready ones to change it. */
function ModelChip(props: { readonly model: ModelRef; readonly choices: ReadonlyArray<ProviderChoice>; readonly onPick: (model: ModelRef) => void; readonly disabled: boolean }) {
  const name = modelName(props.choices, props.model);
  const key = (model: ModelRef) => `${model.instanceId}\u0000${model.model}`;
  const grouped = props.choices.length > 1;
  return (
    // touch:mt-1: under a finger the chip's 44px reaches up into the gap, and on a phone the category
    // pills' row (its -my-1) took its top 3px; 4px more keeps both whole. touch:mb-0.5: the rows below took its last 2px.
    <div className="flex items-center gap-1.5 px-3 text-xs text-muted-foreground touch:mt-1 touch:mb-0.5 sm:px-4" data-testid="template-model">
      {"Runs on "}
      <Menu>
        <MenuTrigger
          render={
            <button
              aria-label={`Model: ${name}. Change`}
              // Under a finger (a phone, a phone on its side, a touch tablet) a clear 12px border makes the
              // tap 44px tall around the same small pill (the fill stops at the border; the ring sits inside
              // it); the negative margin keeps the line's height.
              className="inline-flex items-center gap-1 rounded-full bg-control px-2 py-0.5 font-medium text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 touch:-m-3 touch:border-12 touch:border-transparent touch:bg-clip-padding touch:focus-visible:ring-inset"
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

/**
 * The templates as rows on T3's settings markup (SettingsGroup; a row's title `text-sm
 * font-medium`, lines `text-xs`): the Bot's face, its name, what it does, when it runs and its apps;
 * the whole row opens its preview, where Create and Customize are. The approval promise is said
 * once, under the rows. `keys`: 1–9 move to a row while the gallery has focus (the tooltip says
 * so). `templates`: the rows to show (New Bot's search and chips), every template by default.
 * The rows are one Tab stop (the one last focused): ↑ ↓ Home End move among them.
 * `entry`: the field the gallery opens on instead of the first row (New Bot's search: type to
 * filter at once); ↓ there moves to the first row, ↑ on the first row back to it.
 * `step`: where the open preview lives; New Bot keeps it in the URL so Back closes it
 * (./previewStep), else it is this component's own.
 */
export function TemplateTiles(props: {
  readonly keys?: boolean;
  readonly templates?: ReadonlyArray<BotTemplate>;
  readonly autoFocus?: boolean;
  readonly entry?: RefObject<HTMLInputElement | null>;
  readonly step?: PreviewStep;
}) {
  const oneTap = useOneTapCreate();
  const templates = props.templates ?? BOT_TEMPLATES;
  const count = templates.length;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  // The template whose preview is open (a tap shows what it makes before anything is made).
  const [ownPreview, setOwnPreview] = useState<BotTemplate | null>(null);
  const step = props.step;
  const preview = step ? step.template : ownPreview;
  // The row Tab lands on (roving tabindex): the one last focused, kept inside the rows shown.
  const [current, setCurrent] = useState(0);
  const roving = Math.min(current, Math.max(0, count - 1));
  const intro = usePrefs().newBotIntro;

  const disabled = oneTap.busy !== null || !oneTap.ready;
  // The first row takes the focus New Bot's modal would give its frame, once per set of rows: as
  // the gallery opens, and when the rows change. In a layout effect, so it is there before Base UI's
  // open effect looks (focus already inside: it leaves it). Opened cold, the rows land disabled
  // while the providers load: the row takes it once it can. Never from something inside the modal
  // (the search mid-word, a chip, the X) or from a dialog above it; the composer behind it is no
  // such thing. A ring only for keyboard entry: none at rest (focusVisible: false).
  const focusOwed = useRef(true);
  useLayoutEffect(() => {
    focusOwed.current = true;
  }, [count]);
  // With an `entry` the field takes it at once (it is never disabled), once; on a touch screen it
  // doesn't (the keyboard would cover the rows), so the first row does as before.
  const entryOwed = useRef(true);
  useLayoutEffect(() => {
    const field = props.entry?.current ?? null;
    if (props.autoFocus !== true || field === null || !entryOwed.current || coarsePointer()) return;
    entryOwed.current = false;
    if (document.querySelector("[role=dialog]:not([data-app-modal]),[role=alertdialog]") !== null) return;
    const scope = field.closest<HTMLElement>("[data-app-modal]") ?? document.body;
    const active = document.activeElement;
    if (active !== null && active !== scope && scope.contains(active)) return;
    focusOwed.current = false;
    field.focus();
  }, [props.autoFocus, props.entry]);
  useLayoutEffect(() => {
    const first = refs.current[0];
    if (props.autoFocus !== true || disabled || !focusOwed.current || !first) return;
    if (props.entry?.current && !coarsePointer()) return;
    if (document.querySelector("[role=dialog]:not([data-app-modal]),[role=alertdialog]") !== null) return;
    focusOwed.current = false;
    const scope = first.closest<HTMLElement>("[data-app-modal]") ?? document.body;
    const active = document.activeElement;
    if (active !== null && active !== scope && scope.contains(active)) return;
    first.focus({ focusVisible: false } as FocusOptions);
  }, [props.autoFocus, props.entry, count, disabled]);
  // ↓ in the entry field moves to the first row.
  useEffect(() => {
    const field = props.entry?.current ?? null;
    if (field === null) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "ArrowDown" || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.isComposing) return;
      const first = refs.current[0];
      if (!first || first.disabled) return;
      event.preventDefault();
      first.focus();
    };
    field.addEventListener("keydown", onKey);
    return () => field.removeEventListener("keydown", onKey);
  }, [props.entry]);

  useEffect(() => {
    if (!props.keys) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      // A dialog over the gallery (a preview, the palette) has the key; New Bot's own modal is no such dialog.
      if (document.querySelector("[role=dialog]:not([data-app-modal]),[role=alertdialog]") !== null) return;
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
  }, [props.keys, count]);

  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const entry = props.entry?.current ?? null;
    if (event.key === "ArrowUp" && index === 0 && entry !== null) {
      event.preventDefault();
      entry.focus();
      return;
    }
    const to = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: count - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    refs.current[Math.min(count - 1, Math.max(0, to))]?.focus();
  };
  // A tap can't create yet: the rows say so by looking it, and one line says what to do.
  const unavailable = oneTap.signedOut || oneTap.noProvider;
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
          {oneTap.noProvider ? "Bots can't run here yet: sign in to Claude Code on your computer first." : "Claude Code isn't signed in on your computer yet, so a tap can't make a Bot."}
          {" "}
          {/* Inline in the line; under a finger its padding makes a 44px tap without a taller line. */}
          <Link className="font-medium text-foreground underline underline-offset-2 touch:-mx-1.5 touch:-my-3.5 touch:px-1.5 touch:inline-block touch:py-3.5 touch:leading-4" data-testid="no-provider-sign-in" to="/welcome">
            Sign in
          </Link>
        </p>
      ) : null}
      {unavailable || oneTap.model === null || count === 0 ? null : <ModelChip choices={oneTap.choices} disabled={oneTap.busy !== null} model={oneTap.model} onPick={oneTap.pick} />}
      {count === 0 ? null : (
      <SettingsGroup className="min-w-0">
        {templates.map((template, index) => {
          const busy = oneTap.busy === template.id;
          const outcome = templateOutcome(template);
          return (
            // The whole row opens its preview (v0.7 §0): Create and Customize are there, nothing else on the row.
            <div className="flex min-w-0 items-center" data-busy={busy || undefined} data-slot="settings-row" data-testid={`template-${template.id}`} key={template.id}>
              <button
                aria-haspopup="dialog"
                aria-label={`${template.name}: ${outcome.does} When: ${outcome.runs}. Apps: ${outcome.apps}.`}
                className={cn("flex min-w-0 flex-1 items-center gap-3 px-3 py-3 text-start outline-none transition-colors duration-(--duration-press) hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent/60 disabled:cursor-not-allowed sm:px-4", unavailable && "opacity-50")}
                data-testid={`template-create-${template.id}`}
                data-tile=""
                disabled={disabled}
                onClick={() => (step ? step.open(template) : setOwnPreview(template))}
                onFocus={() => setCurrent(index)}
                onKeyDown={onKeyDown(index)}
                ref={(element) => {
                  refs.current[index] = element;
                }}
                tabIndex={index === roving ? 0 : -1}
                // When it runs and which apps it uses: the tooltip and the name, not a third line (calm-ui §1.8, QA MVP).
                data-apps={outcome.apps}
                data-runs={outcome.runs}
                title={`${outcome.runs} · ${outcome.apps}${props.keys && index < 9 ? ` · Press ${index + 1}` : ""}`}
                type="button"
              >
                <span className="shrink-0">
                  <BotAvatar color={template.avatar.color} shape={template.avatar.shape} size={32} />
                </span>
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="block truncate text-sm font-medium text-foreground">{template.name}</span>
                  <span className="block text-xs leading-normal text-faint" data-testid="template-does">
                    {outcome.does}
                  </span>
                </span>
                {busy ? <Spinner className="size-4 shrink-0" /> : null}
              </button>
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
      {oneTap.error && oneTap.refusal !== null && preview === null ? <RoomRefusalLink className="mx-2 sm:mx-3" code={oneTap.refusal} /> : null}
      <TemplatePreview
        busy={preview !== null && oneTap.busy === preview.id}
        disabled={disabled}
        error={preview !== null ? oneTap.error : null}
        refusal={preview !== null ? oneTap.refusal : null}
        intro={intro}
        modelName={oneTap.model === null ? null : modelName(oneTap.choices, oneTap.model)}
        naming={preview === null ? null : oneTap.nameFor(preview)}
        onClose={() => (step ? step.close() : setOwnPreview(null))}
        // In the URL the new chat replaces the preview's entry (the whole modal leaves with it).
        onCreate={(template) => void oneTap.create(template, step ? { replace: true } : { onCreated: () => setOwnPreview(null) })}
        replaceOnLeave={step !== undefined}
        template={preview}
      />
      {/* The promise, once: true of every Bot, so not on every row (and not over an empty search). */}
      {unavailable || count === 0 ? null : (
        <p className="flex items-start gap-1.5 px-3 text-xs text-muted-foreground sm:px-4" data-testid="template-promise">
          <ShieldCheckIcon aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>
            Routines start paused. Add apps whenever you like.
          </span>
        </p>
      )}
    </div>
  );
}

/** The preview's apps line: "Works best with Gmail. Connect it when you're ready." ("them" for two or more, "Gmail, Drive and Slack"). */
export function appsLine(apps: ReadonlyArray<string>): string {
  if (apps.length === 0) return "No apps. You can give it some later.";
  const named = apps.length === 1 ? apps[0]! : `${apps.slice(0, -1).join(", ")} and ${apps.at(-1)!}`;
  return `Works best with ${named}. Connect ${apps.length === 1 ? "it" : "them"} when you're ready.`;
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
  /** The create's refusal code, for a refusal for room's link. */
  readonly refusal: string | null;
  readonly intro: boolean;
  readonly modelName: string | null;
  /** The name Create makes and the Bots already called that (null: none open). */
  readonly naming: { readonly name: string; readonly twins: ReadonlyArray<string> } | null;
  readonly onCreate: (template: BotTemplate) => void;
  readonly onClose: () => void;
  /** Customize replaces the preview's own entry (./previewStep): Back from the form is the gallery. */
  readonly replaceOnLeave: boolean;
}) {
  // The last template shown stays while the popup closes (its exit animates over the same words).
  const [shown, setShown] = useState<BotTemplate | null>(props.template);
  useEffect(() => {
    if (props.template !== null) setShown(props.template);
  }, [props.template]);
  const template = props.template ?? shown;
  // While Create runs and the popup closes, the name it showed stays (the new Bot is listed by then: it would read "Name 3").
  const live = props.template !== null && !props.busy ? props.naming : null;
  const [kept, setKept] = useState(live);
  useEffect(() => {
    if (live !== null) setKept(live);
  }, [live?.name, live?.twins[0]]);
  const naming = live ?? kept;
  const name = naming?.name ?? template?.name ?? "";
  const twin = naming !== null && naming.twins.length > 0 ? naming.twins[0]! : null;
  const apps = template?.requiredConnectors.map((connector) => appName(connector.app)) ?? [];
  return (
    <Dialog onOpenChange={(open) => (open || props.busy ? undefined : props.onClose())} open={props.template !== null}>
      {/* A phone's close is 44px, as the Settings modal's (QA Q-17). */}
      <DialogPopup className="touch:[&>button[aria-label=Close]]:size-11" data-testid="template-preview">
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
                  <span className="grid gap-0.5">
                    <span data-testid="template-preview-name">
                      {name} with its own chat and memory{props.modelName ? `, on ${props.modelName}` : ""}.
                    </span>
                    {/* The form's twin check, said before Create: the new one gets a number, not a second "Chief of Staff". */}
                    {twin !== null ? (
                      <span className="text-muted-foreground" data-testid="template-preview-twin">
                        You already have a Bot called “{twin}”.
                      </span>
                    ) : null}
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
                  <span data-testid="template-preview-apps">{appsLine(apps)}</span>
                </li>
                {props.intro ? (
                  <li className="flex gap-2.5">
                    <SparklesIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span>It says hello in its chat: what it does and how to start.</span>
                  </li>
                ) : null}
              </ul>
              {props.error ? (
                <p className="mt-3 text-sm text-destructive-foreground" data-testid="template-error" role="alert">
                  {props.error}
                </p>
              ) : null}
              {props.error && props.refusal ? <RoomRefusalLink className="-ms-1 mt-1" code={props.refusal} /> : null}
            </DialogPanel>
            <DialogFooter>
              <DialogClose render={<Button className="touch:h-11" disabled={props.busy} variant="ghost" />}>Cancel</DialogClose>
              <Button className="touch:h-11" data-testid="template-preview-customize" disabled={props.busy} render={<Link replace={props.replaceOnLeave} to={`/bots/new/${template.id}`} />} variant="outline">
                Customize
              </Button>
              <Button className="touch:h-11" busy={props.busy} data-testid="template-preview-create" disabled={props.disabled} onClick={() => props.onCreate(template)}>
                {props.busy ? <Spinner className="size-4" /> : null}
                {props.busy ? "Creating…" : `Create ${name}`}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}
