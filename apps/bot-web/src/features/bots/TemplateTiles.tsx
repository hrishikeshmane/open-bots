/**
 * One tap creates a Bot (simplify-v04 change 8, T3's P12 "create at once when the choice is
 * obvious"): a template tile makes the Bot with the template's defaults (routines paused, no apps,
 * the intro as Settings › General says) and opens its chat. "Customize" on the tile opens the
 * form. Shared by New Bot, the empty Home and the setup wizard's First Bot step. A tap is easy to
 * make by accident, so a taken name becomes "Name 2" and the toast offers Undo (a clean delete).
 * The model it will run on is a chip above the rows (the Settings default, else the server's), one
 * tap to change; the Bot and its intro run on what the chip showed (QA alpha.13 P2).
 */
import { APPROVAL_PROMISE, BOT_TEMPLATES, draftFromTemplate, freeBotName, PlanError, planNewBot, suggestAvatar, templateOutcome, type BotTemplate } from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuRadioItemIndicator, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { SettingsGroup } from "@open-bots/bot-ui/components/SettingsGroup";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { toast } from "~/lib/toast";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { BOTS_PROVIDER_INSTANCE_ID, type ModelRef } from "@open-bots/t3-adapter";
import { ChevronDownIcon, EllipsisIcon, ShieldCheckIcon, SlidersHorizontalIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { CREATED_WITH } from "../../app/version";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { createBot, deleteBot, knownBotRoots, lastBotRecord, refreshBotDirectory, useBotDirectory } from "../../lib/bots";
import { usePrefs } from "../../lib/prefs";
import { BotAvatar } from "./Avatar";
import { useBotProviderChoices, type BotProviderChoices, type ProviderChoice } from "./providers";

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
      setError(cause instanceof PlanError ? cause.message : String(cause));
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
 * the whole row is Create and Customize is its "⋯". The approval
 * promise is said once, under the rows. `keys`: 1–9 move to a row's Create (the New Bot page; the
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

  useEffect(() => {
    // A ring only for keyboard entry: an autofocus at rest shows none (focusVisible: false).
    if (props.autoFocus) refs.current[0]?.focus({ focusVisible: false } as FocusOptions);
    if (!props.keys) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      if (document.querySelector("[role=dialog],[role=alertdialog]") !== null) return;
      const index = Number(event.key) - 1;
      if (Number.isInteger(index) && index >= 0 && index < Math.min(9, count)) {
        // A digit only moves to its row: Enter or a tap creates (a stray key never makes a Bot).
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
                aria-label={`Create ${template.name}: ${outcome.does} When: ${outcome.runs}. Apps: ${outcome.apps}.`}
                className={cn("flex min-w-0 flex-1 items-center gap-3 py-3 ps-3 pe-12 text-start outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed sm:ps-4", unavailable && "opacity-50")}
                data-testid={`template-create-${template.id}`}
                data-tile=""
                disabled={disabled}
                onClick={() => void oneTap.create(template, onCreated ? { onCreated } : {})}
                onKeyDown={onKeyDown(index)}
                ref={(element) => {
                  refs.current[index] = element;
                }}
                // When it runs and which apps it uses: the tooltip and the name, not a third line (calm-ui §1.8, QA MVP).
                data-apps={outcome.apps}
                data-runs={outcome.runs}
                title={`${outcome.runs} · ${outcome.apps}${props.keys && index < 9 ? ` · Create (${index + 1})` : ""}`}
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
      {oneTap.error ? (
        <p className="px-3 text-xs text-destructive-foreground sm:px-4" data-testid="template-error" role="alert">
          {oneTap.error}
        </p>
      ) : null}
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
