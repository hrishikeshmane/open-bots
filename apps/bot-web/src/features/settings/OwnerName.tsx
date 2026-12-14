/**
 * Settings › General › Account, Grok's card: your initials, your name and the computer you are on,
 * and Add a computer. The name (design-grok-shell §2) is blank by default; the launcher keeps it
 * for the whole install (`~/lib/owner`), so the phone and the computer agree. It is edited in
 * place, saved on blur and Enter (Escape puts the saved one back); a phone only reads it, like the
 * other computer settings.
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { UserIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { clampOwnerName, ownerInitials, saveOwnerName, useOwnerName } from "../../lib/owner";
import { shortHostLabel, useActiveServer } from "../connection/health";
import { PHONE_INPUT } from "../connection/ui";
import { SavedMark, SECONDARY, Section, useSavedFlash } from "./rows";

/** As the launcher keeps it (it trims and collapses too): so an unchanged name isn't sent again. */
const tidy = (value: string) => value.replace(/\s+/gu, " ").trim();

export function OwnerNameSection() {
  const { environment } = useActiveServer();
  const phone = useIsPhoneCredential();
  const owner = useOwnerName();
  const [draft, setDraft] = useState(owner.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const editing = useRef(false);
  const [shown, flash] = useSavedFlash();
  // The saved name (read late, or changed by another tab's save) shows unless it is being typed over.
  useEffect(() => {
    if (!editing.current) setDraft(owner.name ?? "");
  }, [owner.name]);

  const save = async (value: string) => {
    editing.current = false;
    const next = tidy(value);
    if (next === (owner.name ?? "")) {
      setDraft(owner.name ?? "");
      return;
    }
    const result = await saveOwnerName(next === "" ? null : next);
    if (result.ok) {
      setError(null);
      flash();
    } else setError(result.error);
  };

  const fallback = "Your name";
  const readOnly = phone || owner.status !== "ready";
  const line =
    error !== null ? (
      <span className="text-error-foreground" data-testid="owner-name-error" role="alert">
        {error}
      </span>
    ) : phone ? (
      "Change your name on your computer."
    ) : owner.status === "unavailable" ? (
      "Can't reach the computer right now, so its name shows."
    ) : (
      `What your Bots call you · on ${environment ? shortHostLabel(environment.label) : "this computer"}`
    );
  return (
    <Section id="account" title="You">
      <div className="flex items-center gap-3.5 px-4 py-4 max-sm:flex-wrap" data-testid="account-card">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-control text-[15px] text-muted-foreground">
          {ownerInitials(owner.name) ?? <UserIcon className="size-5" strokeWidth={1.75} />}
        </span>
        <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-58px)]">
          <div className="flex min-w-0 items-center gap-2">
            <Input
              aria-label="Your name"
              autoComplete="name"
              // The name as text until it is edited: no field border, Grok's 15px name.
              className={cn(
                "-ms-2 max-w-72 rounded-lg border-transparent bg-transparent text-[15px] text-strong shadow-none has-disabled:opacity-100 sm:text-[15px] not-focus-within:hover:bg-row-hover dark:bg-transparent [&_[data-slot=input]]:px-2 before:hidden",
                PHONE_INPUT,
              )}
              data-testid="owner-name"
              disabled={readOnly}
              onBlur={(event) => void save(event.currentTarget.value)}
              onChange={(event) => {
                editing.current = true;
                setDraft(clampOwnerName(event.currentTarget.value));
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                } else if (event.key === "Escape" && editing.current) {
                  // Keeps the settings dialog open: this Escape only undoes the typing.
                  event.preventDefault();
                  event.stopPropagation();
                  editing.current = false;
                  setDraft(owner.name ?? "");
                  setError(null);
                }
              }}
              placeholder={fallback}
              value={draft}
            />
            <SavedMark shown={shown} testId="owner-name-saved" />
          </div>
          <p className="text-[13.5px] text-muted-foreground md:truncate" data-testid="owner-name-line">{line}</p>
        </div>
        {phone ? null : (
          <Button className={cn(SECONDARY, "max-sm:ms-[58px]")} data-testid="account-add-computer" render={<Link to="/connect" />} size="xs" variant="ghost">
            Add a computer
          </Button>
        )}
      </div>
    </Section>
  );
}
