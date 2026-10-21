/**
 * The Computer page's address field (docs/hld/computer-use.md, phase 2), while you hold the computer.
 * The page is dark in both themes: everything takes the page's colours (`computer-*`), never the theme's.
 */
import { MAX_ADDRESS_LENGTH } from "@open-bots/bot-kit/control";
import { useId, useRef, useState, type KeyboardEvent } from "react";

/** What the address field shows when you aren't typing: the page's address, nothing for a blank page. */
export function shownAddress(url: string | null): string {
  return url === null || url === "about:blank" ? "" : url;
}

/**
 * The address field (placeholder "Type an address"; Enter opens it in the tab you watch). Only
 * while you hold the computer. `onOpen` answers null, or why the address wasn't opened (the
 * launcher's sentence: a local address, another kind of link).
 */
export function ComputerAddress(props: { readonly url: string | null; readonly onOpen: (url: string) => Promise<string | null> }) {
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
    <div className="grid w-full gap-1">
      <input
        aria-describedby={error ? errorId : undefined}
        aria-invalid={error ? true : undefined}
        aria-label="Address"
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        className="h-9 w-full min-w-0 rounded-full bg-computer-glass px-4 text-[13.5px] text-computer-fg outline-none placeholder:text-computer-faint focus-visible:ring-2 focus-visible:ring-computer-muted/60 disabled:opacity-60 max-md:h-11 max-md:text-base"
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
        ref={input}
        spellCheck={false}
        type="text"
        value={value}
      />
      {error ? (
        <p className="m-0 px-4 text-[12.5px] text-computer-log" data-testid="computer-address-error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
