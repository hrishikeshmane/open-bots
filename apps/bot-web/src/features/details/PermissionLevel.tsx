/**
 * How much a Bot does without asking (bot-kit permissions; the launcher keeps it), as one control
 * for the Bot panel's Permissions row and Bot settings › Permissions: the three levels in a menu,
 * read from the tab's one permissions store (lib/permissions), so both open on the level they
 * already know and the chat's safety line follows a change. A change says so in place: the ⌄
 * becomes a check for a moment. A phone's token can't change it (`editable` false).
 */
import { levelOf, PERMISSION_LEVEL_COPY, PERMISSION_LEVELS, type PermissionLevel } from "@open-bots/bot-kit/permissions";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useEffect, useState, type KeyboardEvent } from "react";

import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { usePermissions } from "../../lib/permissions";

/** How long a change says it saved before the ⌄ comes back. */
const SAVED_MS = 1600;

export interface LevelChoice {
  /** The level it runs at (the one being saved, while it saves); null until read. */
  readonly level: PermissionLevel | null;
  /** This browser may change it (a computer's token, not a phone's). */
  readonly editable: boolean;
  readonly choose: (next: PermissionLevel) => void;
  readonly saved: boolean;
  /** The last change didn't save: the reason, or "" when the launcher gave none. */
  readonly failed: string | null;
}

export function useLevelChoice(slug: string): LevelChoice {
  const phone = useIsPhoneCredential();
  const { view, error, save } = usePermissions();
  const [pending, setPending] = useState<PermissionLevel | null>(null);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), SAVED_MS);
    return () => clearTimeout(timer);
  }, [saved]);
  const control = phone ? null : launcherControlClient();
  const choose = (next: PermissionLevel) => {
    if (view === null || control === null || next === levelOf(view, slug)) return;
    setPending(next);
    setSaved(false);
    setFailed(false);
    void (async () => {
      const result = await control.permissions.setBot(slug, next);
      await save(Promise.resolve(result));
      setPending(null);
      if (result.ok) setSaved(true);
      else setFailed(true);
    })();
  };
  return { level: view === null ? null : (pending ?? levelOf(view, slug)), editable: control !== null, choose, saved, failed: failed ? (error ?? "") : null };
}

/** "Couldn't save that (reason)". */
export const levelFailedText = (failed: string) => `Couldn't save that${failed ? ` (${failed})` : ""}`;

/**
 * The three levels as radio rows (the panel's Permissions sub-page, shell design §4): each level's
 * name over what runs and what asks, words unchanged. Arrow keys move and choose, as a native
 * radio group. A phone's token sees them, unchangeable.
 */
export function LevelRadios(props: { readonly choice: LevelChoice & { readonly level: PermissionLevel } }) {
  const { choice } = props;
  const pick = (next: PermissionLevel) => {
    if (choice.editable) choice.choose(next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = PERMISSION_LEVELS.indexOf(choice.level);
    const next = PERMISSION_LEVELS[(index + step + PERMISSION_LEVELS.length) % PERMISSION_LEVELS.length]!;
    pick(next);
    const group = event.currentTarget.parentElement;
    group?.querySelector<HTMLButtonElement>(`[data-level="${next}"]`)?.focus();
  };
  return (
    <div aria-label="Permission level" className="grid" data-testid="permissions-levels" role="radiogroup">
      {PERMISSION_LEVELS.map((option) => {
        const checked = option === choice.level;
        return (
          <button
            aria-checked={checked}
            aria-disabled={!choice.editable || undefined}
            className="flex w-full items-start gap-3 px-3.5 py-3 text-start outline-none transition-[background-color] duration-(--duration-color) enabled:hover:bg-(--panel-row-hover) focus-visible:bg-(--panel-row-hover) focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset max-md:min-h-11"
            data-level={option}
            data-testid={`permissions-level-${option}`}
            key={option}
            onClick={() => pick(option)}
            onKeyDown={onKeyDown}
            role="radio"
            tabIndex={checked ? 0 : -1}
            type="button"
          >
            <span aria-hidden="true" className={cn("mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border border-muted-foreground/60", checked && "border-strong bg-strong")}>
              {checked ? <span className="size-1.5 rounded-full bg-background" /> : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium text-foreground">{PERMISSION_LEVEL_COPY[option].line}</span>
              <span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground">{PERMISSION_LEVEL_COPY[option].summary}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
