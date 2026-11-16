/**
 * Add your own API (docs/design/apps-v2.md §1.2, "Add from a URL"), a view of Connect apps: the
 * address (a pasted one comes filled in), its kind (OpenAPI or MCP, guessed from the address until
 * you pick one; GraphQL says "soon"), a name (from the address until you change it) and the key, if
 * the API needs one. Add API checks it; a refusal is one plain line under its field. Once added,
 * the same view says what it found (its tools and their kinds, where the key goes) and Done opens
 * the app's page, where you give it to Bots. An MCP server added without a key ends as before: on
 * the grid, or on its page with Connect when it signs in with a browser. The key is never shown
 * again and leaves this view's state once the API is added.
 */
import { addressHint, CLASS_LABEL, CUSTOM_API_SAFETY_LINE, customApiFound, customApiKeyProblem, customApiRefusal, customApiUrlProblem, guessApiKind, KEY_HINT, KEY_TRUST_LINE, localOriginLine, type CustomApiRefusal } from "@open-bots/bot-kit/connectors";
import type { AddedCustomApp, CatalogApp, CustomApiKind } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { SettingsGroup } from "@open-bots/bot-ui/components/SettingsGroup";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { addCustomApp, appsOnNow, readConnectorCatalog, useAvailableApps } from "../../lib/connectors";
import { PHONE_INPUT } from "../connection/ui";
import { openConnectApps } from "./dialogStore";
import { AppMark } from "./parts";
import { toolTitle } from "./ToolSwitches";

/** A name from an address: "https://mcp.linear.app/mcp" → "Linear". */
export function nameFromUrl(raw: string): string {
  try {
    const host = new URL(raw).hostname.replace(/^(www|mcp|api|app)\./, "");
    const word = host.split(".").find((part) => !["mcp", "api", "www", "app"].includes(part)) ?? host;
    return word.length === 0 ? "" : word[0]!.toUpperCase() + word.slice(1);
  } catch {
    return "";
  }
}

type Kind = CustomApiKind | "graphql";

const PLACEHOLDER: Readonly<Record<Kind, string>> = { openapi: "https://api.example.com/openapi.json", mcp: "https://example.com/mcp", graphql: "https://api.example.com/graphql" };

/** The found state lists this many tools; the app's page has them all. */
const FOUND_SHOWN = 8;

function Field(props: { readonly field: "url" | "name" | "key"; readonly label: string; readonly hint?: ReactNode; readonly hintTestId?: string; readonly error?: string | null; readonly footer?: ReactNode; readonly children: (id: string, noteId: string) => ReactNode }) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className="grid gap-1.5" data-field={props.field}>
      <label className="text-[13px] font-medium text-strong max-md:text-[15px]" htmlFor={id}>
        {props.label}
      </label>
      {props.children(id, noteId)}
      {props.error ? (
        <p className="text-[12px] text-destructive-foreground max-md:text-[13.5px]" data-testid="url-field-error" id={noteId} role="alert">
          {props.error}
        </p>
      ) : props.hint ? (
        <p className="text-[12px] text-muted-foreground max-md:text-[13.5px]" data-testid={props.hintTestId} id={noteId}>
          {props.hint}
        </p>
      ) : null}
      {props.footer}
    </div>
  );
}

interface Found {
  readonly added: AddedCustomApp;
  readonly listed: CatalogApp | null;
  readonly keyGiven: boolean;
}

export function AddFromUrlView(props: { readonly url: string }) {
  const available = useAvailableApps();
  const allowLocal = "value" in available ? available.value?.allowLocal : undefined;
  const [url, setUrl] = useState(props.url);
  const [name, setName] = useState(() => nameFromUrl(props.url));
  const [named, setNamed] = useState(false);
  const [kind, setKind] = useState<Kind>(() => guessApiKind(props.url, "openapi"));
  const [picked, setPicked] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [refusal, setRefusal] = useState<CustomApiRefusal | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  if (found !== null) return <FoundView {...found} />;
  const addable = kind === "graphql" ? null : kind;
  const urlProblem = addable === null ? null : customApiUrlProblem(url, addable);
  const keyProblem = customApiKeyProblem(key);
  const clear = (field: CustomApiRefusal["field"]) => {
    if (refusal?.field === field) setRefusal(null);
  };
  const submit = async () => {
    setTouched(true);
    if (addable === null || urlProblem !== null || keyProblem !== null || name.trim().length === 0) return;
    setBusy(true);
    setRefusal(null);
    const on = await appsOnNow();
    if (!on.ok) {
      setBusy(false);
      return setRefusal({ field: "url", line: on.error });
    }
    const keyGiven = key.trim().length > 0;
    // A second Add after `key_host` is the owner's yes to that host; a changed address starts over (the refusal is cleared with it).
    const keyHost = refusal?.keyHost;
    const result = await addCustomApp(name, url, { kind: addable, ...(keyGiven ? { key } : {}), ...(keyHost === undefined ? {} : { keyHost }) });
    if (!result.ok) {
      setBusy(false);
      const said = customApiRefusal(result, { name, kind: addable });
      // A key the API refused is no use again: the field starts empty for the right one.
      if (said.field === "key" && said.keyHost === undefined) setKey("");
      return setRefusal(said);
    }
    setKey("");
    const app = result.value.app;
    const listed = (await readConnectorCatalog())?.apps.find((candidate) => candidate.id === app.id) ?? null;
    setBusy(false);
    if ((result.value.kind ?? addable) === "openapi" || keyGiven) return setFound({ added: result.value, listed, keyGiven });
    if (app.needsAccount && listed !== null) return openConnectApps({ kind: "detail", key: `app:${listed.id}` });
    openConnectApps({ kind: "grid" }, { focus: `app:${app.id}`, notice: `Added ${app.name}. It needs no sign-in.${result.value.localOrigin ? ` ${localOriginLine(result.value.localOrigin)}` : ""}` });
  };
  return (
    <form
      className={cn("grid gap-5", PHONE_INPUT)}
      data-testid="add-from-url"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <h3 className="text-base font-semibold text-strong">Add your own API</h3>
      <div className="grid gap-2">
        <Field error={refusal?.field === "url" ? refusal.line : touched || url.length > 8 ? urlProblem : null} field="url" hint={addressHint(allowLocal)} label="Address">
          {(id, noteId) => (
            <Input
              aria-describedby={noteId}
              autoCapitalize="none"
              autoComplete="off"
              data-testid="url-address"
              id={id}
              inputMode="url"
              maxLength={2048}
              onChange={(event) => {
                const next = event.currentTarget.value;
                setUrl(next);
                clear("url");
                if (refusal?.keyHost !== undefined) setRefusal(null);
                if (!named) setName(nameFromUrl(next));
                if (!picked && addable !== null) setKind(guessApiKind(next, addable));
              }}
              placeholder={PLACEHOLDER[kind]}
              spellCheck={false}
              value={url}
            />
          )}
        </Field>
        <ToggleGroup
          aria-label="Kind"
          onValueChange={(value) => {
            if (!value[0]) return;
            setKind(value[0] as Kind);
            setPicked(true);
          }}
          value={[kind]}
          variant="pill"
        >
          <Toggle data-testid="url-kind-openapi" value="openapi">
            OpenAPI
          </Toggle>
          <Toggle data-testid="url-kind-mcp" value="mcp">
            MCP
          </Toggle>
          <Toggle data-testid="url-kind-graphql" value="graphql">
            GraphQL
          </Toggle>
        </ToggleGroup>
        {kind === "graphql" ? (
          <p className="text-xs text-muted-foreground" data-testid="url-kind-soon">
            OpenBots can't add GraphQL APIs yet.
          </p>
        ) : null}
      </div>
      <Field error={refusal?.field === "name" ? refusal.line : touched && name.trim().length === 0 ? "Give it a name." : null} field="name" label="Name">
        {(id, noteId) => (
          <Input
            aria-describedby={noteId}
            autoComplete="off"
            data-testid="url-name"
            id={id}
            maxLength={120}
            onChange={(event) => {
              setNamed(true);
              setName(event.currentTarget.value);
              clear("name");
            }}
            value={name}
          />
        )}
      </Field>
      <Field
        error={refusal?.field === "key" ? refusal.line : keyProblem}
        field="key"
        footer={<p className="text-xs text-muted-foreground">{KEY_TRUST_LINE}</p>}
        hint={KEY_HINT[addable ?? "openapi"]}
        hintTestId="url-key-hint"
        label="API key or token"
      >
        {(id, noteId) => (
          <Input
            aria-describedby={noteId}
            autoCapitalize="none"
            autoComplete="off"
            data-testid="url-key"
            id={id}
            onChange={(event) => {
              setKey(event.currentTarget.value);
              clear("key");
            }}
            spellCheck={false}
            type="password"
            value={key}
          />
        )}
      </Field>
      <div className="flex justify-end">
        <Button data-testid="url-add" disabled={busy || addable === null} type="submit">
          {busy ? <Spinner className="size-4" /> : null} {busy ? "Checking…" : refusal?.keyHost ? `Send key to ${refusal.keyHost}` : "Add API"}
        </Button>
      </div>
    </form>
  );
}

/** Added: what it found, and Done to the app's page, where you give it to Bots. */
function FoundView(props: Found) {
  const summary = customApiFound(props.added, { listed: props.listed, keyGiven: props.keyGiven });
  const tools = props.listed?.tools ?? [];
  const shown = tools.slice(0, FOUND_SHOWN);
  const done = useRef<HTMLButtonElement | null>(null);
  // The form's button is gone: the next step takes the focus.
  useEffect(() => done.current?.focus(), []);
  return (
    <div className="enter-fade grid gap-5" data-testid="custom-found">
      <div className="flex items-center gap-3" role="status">
        <AppMark className="rounded-xl" icons={props.listed?.icons} size={40} slug={props.added.app.slug} />
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-strong">{summary.added}</h3>
          {summary.found ? (
            <p className="text-xs text-muted-foreground" data-testid="custom-found-count">
              {summary.found}
            </p>
          ) : null}
        </div>
      </div>
      {shown.length > 0 ? (
        <div className="grid gap-1.5">
          <SettingsGroup>
            {shown.map((tool) => (
              <div className="flex min-h-10 items-center gap-3 px-3 py-2 sm:px-4" data-class={tool.class} data-testid="custom-found-tool" key={tool.appTool}>
                <span className="min-w-0 flex-1 truncate text-[13px] text-foreground" title={tool.appTool}>
                  {toolTitle(tool)}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{CLASS_LABEL[tool.class]}</span>
              </div>
            ))}
          </SettingsGroup>
          {tools.length > shown.length ? <p className="px-1 text-xs text-muted-foreground">And {tools.length - shown.length} more.</p> : null}
        </div>
      ) : null}
      <div className="grid gap-1 px-1 text-xs text-muted-foreground">
        <p>{CUSTOM_API_SAFETY_LINE}</p>
        {summary.keySent ? <p data-testid="custom-key-sent">{summary.keySent}</p> : null}
        {summary.unchecked ? <p data-testid="custom-key-unchecked">{summary.unchecked}</p> : null}
        {summary.local ? <p>{summary.local}</p> : null}
      </div>
      <div className="flex justify-end">
        <Button data-testid="custom-found-done" onClick={() => openConnectApps({ kind: "detail", key: `app:${props.added.app.id}` })} ref={done} type="button">
          Done
        </Button>
      </div>
    </div>
  );
}
