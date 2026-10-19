/**
 * One tap creates a Bot (simplify-v04 change 8, T3's P12 "create at once when the choice is
 * obvious"): a template tile makes the Bot with the template's defaults (routines paused, no apps,
 * the intro as Settings › General says) and opens its chat. "Customize" on the tile opens the
 * form. Shared by New Bot, the empty Home and the setup wizard's First Bot step. A tap is easy to
 * make by accident, so a taken name becomes "Name 2" and the toast offers Undo (a clean delete).
 */
import { BOT_TEMPLATES, draftFromTemplate, freeBotName, PlanError, planNewBot, suggestAvatar, templateOutcome, type BotTemplate } from "@open-bots/bot-kit/bots";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { showToast } from "@open-bots/bot-ui/components/toast";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { ShieldCheckIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

import { CREATED_WITH } from "../../app/version";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { createBot, deleteBot, knownBotRoots, lastBotRecord, refreshBotDirectory, useBotDirectory } from "../../lib/bots";
import { usePrefs } from "../../lib/prefs";
import { BotAvatar } from "./Avatar";
import { useBotProviderChoices } from "./providers";

/** Creates a Bot from a template in one call; `busy` names the template while it runs. */
export function useOneTapCreate() {
  const navigate = useNavigate();
  const directory = useBotDirectory();
  const prefs = usePrefs();
  const providers = useBotProviderChoices(directory.environmentId);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = providers.defaultModel !== null && directory.environmentId !== null && directory.root !== null;
  const create = async (template: BotTemplate, options: { readonly onCreated?: (slug: string) => void } = {}) => {
    const control = launcherControlClient();
    if (busy !== null || !ready || control === null || providers.defaultModel === null || directory.environmentId === null || directory.root === null) return;
    setBusy(template.id);
    setError(null);
    try {
      const usedColors = directory.records.flatMap((record) => (record.spec ? [record.spec.avatar.color] : []));
      const name = freeBotName(template.name, directory.records);
      const draft = { ...draftFromTemplate(template, { model: providers.defaultModel, avatar: suggestAvatar(template.name, usedColors) }), name };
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
      showToast(`Created ${name}`, "info", { label: "Undo", run: () => void undoCreate(slug, name, environmentId) });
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
      showToast(`Couldn't undo: ${name} isn't listed yet`, "error", undefined, "Delete it from its Edit page.");
      return;
    }
    const result = await deleteBot({ environmentId, control, record: found.record, roots: knownBotRoots(environmentId) ?? [directory.root ?? ""] });
    if (!result.ok) {
      showToast(`Couldn't undo ${name}`, "error", undefined, result.error);
      return;
    }
    void navigate({ to: "/" });
    showToast(`Removed ${name}`);
  };
  // Loaded, with a provider for Bots but none that can run one now: the Bots aren't signed in (v0.5 QA bug 9).
  const signedOut = providers.loaded && providers.choices.length > 0 && providers.defaultModel === null;
  return { create, busy, error, ready, signedOut, noProvider: providers.loaded && providers.choices.length === 0, instanceId: providers.defaultModel?.instanceId ?? null };
}

/**
 * The four templates as tiles, outcome first (research 19 move 5): what it does, when it runs,
 * which apps, and that nothing sends until you approve it. `keys`: 1–4 move to a tile (the New
 * Bot page; the tooltip says so). `compact`: one column of short tiles (Home, the wizard): what
 * it does and the approval line.
 */
export function TemplateTiles(props: { readonly keys?: boolean; readonly compact?: boolean; readonly onCreated?: (slug: string) => void; readonly autoFocus?: boolean }) {
  const oneTap = useOneTapCreate();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onCreated = props.onCreated;

  useEffect(() => {
    if (props.autoFocus) refs.current[0]?.focus();
    if (!props.keys) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      if (document.querySelector("[role=dialog],[role=alertdialog]") !== null) return;
      const index = Number(event.key) - 1;
      if (Number.isInteger(index) && index >= 0 && index < BOT_TEMPLATES.length) {
        // A digit only moves to its tile: Enter or a tap creates (a stray key never makes a Bot).
        event.preventDefault();
        refs.current[index]?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.keys, props.autoFocus]);

  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const columns = !props.compact && window.matchMedia("(min-width: 640px)").matches ? 2 : 1;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    refs.current[Math.min(BOT_TEMPLATES.length - 1, Math.max(0, index + step))]?.focus();
  };
  const disabled = oneTap.busy !== null || !oneTap.ready;
  // A tap can't create yet: the tiles say so by looking it, and one line says what to do.
  const unavailable = oneTap.signedOut || oneTap.noProvider;
  const onSetup = useRouterState({ select: (state) => state.location.pathname === "/welcome" });
  // Creating is the computer's (the New Bot pages are computer-only, LocalOnly.tsx).
  if (useIsPhoneCredential()) {
    return (
      <p className="px-1 text-[15px] text-muted-foreground" data-testid="template-tiles-phone">
        Create a Bot on your computer; it shows up here.
      </p>
    );
  }

  return (
    <div className="grid gap-2.5" data-instance={oneTap.instanceId ?? undefined} data-testid="template-tiles" data-unavailable={unavailable || undefined}>
      {/* Above the tiles, so it is read before a tap (at 390 the tiles fill the screen). */}
      {unavailable ? (
        <p className="px-1 text-[13px] text-muted-foreground max-md:text-[14px]" data-testid="no-provider">
          {oneTap.noProvider ? "No provider can run Bots here yet: sign your Bots in to Claude first." : "Your Bots aren't signed in yet, so a tap can't make one."}
          {onSetup ? null : (
            <>
              {" "}
              {/* Inline in the line; on a phone its padding makes a 44px tap without a taller line. */}
              <Link className="font-medium text-foreground underline underline-offset-2 max-md:-mx-1.5 max-md:-my-3.5 max-md:px-1.5 max-md:py-3.5" data-testid="no-provider-sign-in" to="/welcome">
                Sign in
              </Link>
            </>
          )}
        </p>
      ) : null}
      <div className={cn("grid gap-2.5", !props.compact && "sm:grid-cols-2")}>
        {BOT_TEMPLATES.map((template, index) => {
          const busy = oneTap.busy === template.id;
          const outcome = templateOutcome(template);
          return (
            <div
              className={cn(
                "flex items-center gap-1 rounded-xl border border-border-soft bg-surface pe-2 shadow-card transition-colors has-[button[data-tile]:focus-visible]:ring-2 has-[button[data-tile]:focus-visible]:ring-ring",
                unavailable ? "shadow-none" : "has-[button[data-tile]:hover]:bg-row-hover",
              )}
              data-busy={busy || undefined}
              data-testid={`template-${template.id}`}
              key={template.id}
            >
              <button
                aria-label={`Create ${template.name}: ${outcome.does} When: ${outcome.runs}. Apps: ${outcome.apps}. ${outcome.waits}`}
                className={cn("grid min-w-0 flex-1 grid-cols-[44px_minmax(0,1fr)] items-center gap-3 rounded-xl p-3 text-left outline-none disabled:cursor-default max-md:p-3.5", unavailable && "opacity-50")}
                data-testid={`template-create-${template.id}`}
                data-tile=""
                disabled={disabled}
                onClick={() => void oneTap.create(template, onCreated ? { onCreated } : {})}
                onKeyDown={onKeyDown(index)}
                ref={(element) => {
                  refs.current[index] = element;
                }}
                title={`Create ${template.name}`}
                type="button"
              >
                {/* A tile in the Bot's own tint: meeting a teammate, not picking a setting. */}
                <span className="grid size-11 place-items-center rounded-xl bg-bot-tint" style={{ "--bot": template.avatar.color } as CSSProperties}>
                  {busy ? <Spinner className="size-5 text-bot" /> : <BotAvatar color={template.avatar.color} shape={template.avatar.shape} size={32} />}
                </span>
                <span className="grid min-w-0 gap-0.5">
                  <span className="truncate text-[14px] font-semibold text-strong max-md:text-[16px]">{template.name}</span>
                  <span className="text-[13px] leading-snug text-muted-foreground max-md:text-[14px]" data-testid="template-does">
                    {outcome.does}
                  </span>
                  {props.compact ? null : (
                    <span className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-xs leading-snug max-md:text-[13px]">
                      <span className="text-faint">When</span>
                      <span className="text-muted-foreground" data-testid="template-runs">
                        {outcome.runs}
                      </span>
                      <span className="text-faint">Apps</span>
                      <span className="text-muted-foreground" data-testid="template-apps">
                        {outcome.apps}
                      </span>
                    </span>
                  )}
                  <span className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground max-md:text-[13px]" data-testid="template-waits">
                    <ShieldCheckIcon className="size-3 shrink-0 text-success" /> {outcome.waits}
                  </span>
                </span>
              </button>
              <Button className="max-md:min-h-11" data-testid={`template-customize-${template.id}`} render={<Link to={`/bots/new/${template.id}`} />} size="xs" variant="ghost">
                Customize
              </Button>
            </div>
          );
        })}
      </div>
      {oneTap.error ? (
        <p className="px-1 text-[13px] text-destructive-foreground" data-testid="template-error" role="alert">
          {oneTap.error}
        </p>
      ) : null}
      {unavailable ? null : (
        <p className="px-1 text-xs text-muted-foreground max-md:text-[13px]">Routines start paused, and a Bot has no apps until you give it some.</p>
      )}
    </div>
  );
}
