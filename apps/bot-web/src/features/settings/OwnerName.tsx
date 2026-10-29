/**
 * Settings › General › Your name (design-grok-shell §2): blank by default; the launcher keeps it
 * for the whole install (`~/lib/owner`), so the phone and the computer agree. Saved on blur and
 * Enter (Escape puts the saved one back); a phone only reads it, like the other computer settings.
 */
import { Input } from "@open-bots/bot-ui/components/input";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useEffect, useRef, useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { clampOwnerName, ownerDisplayName, saveOwnerName, useOwnerName } from "../../lib/owner";
import { useActiveServer } from "../connection/health";
import { PHONE_INPUT } from "../connection/ui";
import { Row, Section } from "./rows";

/** As the launcher keeps it (it trims and collapses too): so an unchanged name isn't sent again. */
const tidy = (value: string) => value.replace(/\s+/gu, " ").trim();

export function OwnerNameSection() {
  const { environment } = useActiveServer();
  const phone = useIsPhoneCredential();
  const owner = useOwnerName();
  const [draft, setDraft] = useState(owner.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const editing = useRef(false);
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
    if (result.ok) setError(null);
    else setError(result.error);
  };

  const fallback = ownerDisplayName(null, environment?.label);
  const readOnly = phone || owner.status !== "ready";
  return (
    <Section id="your-name" title="You">
      <Row
        control={
          <Input
            aria-label="Your name"
            autoComplete="name"
            className={cn("w-56 max-sm:w-full", PHONE_INPUT)}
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
        }
        description={
          error !== null ? (
            <span className="text-error-foreground" data-testid="owner-name-error" role="alert">
              {error}
            </span>
          ) : phone ? (
            "Change this on your computer."
          ) : owner.status === "unavailable" ? (
            "Can't reach the launcher right now, so the computer's name shows."
          ) : (
            "Shown at the bottom of the sidebar. Blank uses the computer's name."
          )
        }
        title="Your name"
      />
    </Section>
  );
}
