/**
 * The Computer page's address field (docs/hld/computer-use.md, phase 2), while you hold the computer.
 * On the Computer page (dark in both themes) everything takes the page's colours (`computer-*`); in the panel's Computer tab (`tone="panel"`) the theme's.
 */
import { MAX_ADDRESS_LENGTH } from "@open-bots/bot-kit/control";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { GlobeIcon, LockIcon } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type Ref } from "react";

import type { ComputerTone } from "./computerPill";

const FIELD: Readonly<Record<ComputerTone, string>> = {
  page: "h-9 w-full min-w-0 rounded-full bg-computer-glass px-4 text-[13.5px] text-computer-fg outline-none placeholder:text-computer-faint focus-visible:ring-2 focus-visible:ring-computer-muted/60 disabled:opacity-60 max-md:h-11 max-md:text-base",
  panel: "h-[30px] w-full min-w-0 rounded-full bg-control ps-7 pe-3 text-[12.5px] text-foreground outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 max-md:h-11 max-md:text-base",
};

/** The address pill's mark: a lock on https, else a globe. */
export function AddressMark(props: { readonly url: string | null }) {
  const Mark = props.url?.startsWith("https:") ? LockIcon : GlobeIcon;
  return <Mark aria-hidden="true" className="pointer-events-none absolute start-2.5 top-[15px] size-3.5 -translate-y-1/2 text-faint max-md:top-[22px]" />;
}

/** What the address field shows when you aren't typing: the page's address, nothing for a blank page. */
export function shownAddress(url: string | null): string {
  return url === null || url === "about:blank" ? "" : url;
}

/**
 * The address field (placeholder "Type an address"; Enter opens it in the tab you watch). Only
 * while you hold the computer. `onOpen` answers null, or why the address wasn't opened (the
 * launcher's sentence: a local address, another kind of link).
 */
export function ComputerAddress(props: { readonly url: string | null; readonly onOpen: (url: string) => Promise<string | null>; readonly tone?: ComputerTone; readonly inputRef?: Ref<HTMLInputElement> }) {
  const tone = props.tone ?? "page";
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const value = draft ?? shownAddress(props.url);
  const open = async () => {
    const url = value.trim();
    if (url === "" || busy) return;
    if (url.length > MAX_ADDRESS_LENGTH) return setError("That address is too long.");
    setBusy(true);
    const refusal = await props.onOpen(url);
    setBusy(false);
    setError(refusal);
    if (refusal === null) {
      setDraft(null);
      input.current?.blur();
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // The page's own keys (Escape closes it) never see what is typed here.
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      void open();
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDraft(null);
      setError(null);
      event.currentTarget.blur();
    }
  };
  return (
    <div className="relative grid w-full min-w-0 gap-1">
      {tone === "panel" ? <AddressMark url={props.url} /> : null}
      <input
        aria-describedby={error ? errorId : undefined}
        aria-invalid={error ? true : undefined}
        aria-label="Address"
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        className={FIELD[tone]}
        data-testid="computer-address"
        disabled={busy}
        enterKeyHint="go"
        inputMode="url"
        maxLength={MAX_ADDRESS_LENGTH + 1}
        onBlur={() => {
          if (!busy) setDraft(null);
        }}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          setError(null);
        }}
        onFocus={(event) => {
          setDraft(value);
          event.currentTarget.select();
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => event.stopPropagation()}
        placeholder="Type an address"
        ref={(element) => {
          input.current = element;
          if (typeof props.inputRef === "function") props.inputRef(element);
          else if (props.inputRef) props.inputRef.current = element;
        }}
        spellCheck={false}
        type="text"
        value={value}
      />
      {error ? (
        <p className={cn("m-0 px-4 text-[12.5px]", tone === "panel" ? "text-muted-foreground" : "text-computer-log")} data-testid="computer-address-error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
