/**
 * Add your own app (docs/design/apps-v2.md §1.2, "Add from a URL"), a view of Connect apps: the
 * address (a pasted one comes filled in), a name (from the address until you change it), and the
 * kind. Executor imports MCP servers only, so OpenAPI and GraphQL say "soon" (research 22 §11
 * step 8). Add app checks the server; a refusal is one plain line under its field; an added app is
 * highlighted on the grid, and one that signs in opens on its detail with Connect.
 */
import { addAppErrorText, customAppUrlProblem, localOriginLine, urlErrorLine } from "@open-bots/bot-kit/connectors";
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useId, useState, type ReactNode } from "react";

import { addCustomApp, appsOnNow, readConnectorCatalog } from "../../lib/connectors";
import { PHONE_INPUT } from "../connection/ui";
import { openConnectApps } from "./dialogStore";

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

function Field(props: { readonly label: string; readonly hint?: ReactNode; readonly error?: string | null; readonly children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label className="text-[13px] font-medium text-strong max-md:text-[15px]" htmlFor={id}>
        {props.label}
      </label>
      {props.children(id)}
      {props.error ? (
        <p className="text-[12px] text-destructive-foreground max-md:text-[13.5px]" data-testid="url-field-error" role="alert">
          {props.error}
        </p>
      ) : props.hint ? (
        <p className="text-[12px] text-muted-foreground max-md:text-[13.5px]">{props.hint}</p>
      ) : null}
    </div>
  );
}

export function AddFromUrlView(props: { readonly url: string }) {
  const [url, setUrl] = useState(props.url);
  const [name, setName] = useState(() => nameFromUrl(props.url));
  const [named, setNamed] = useState(false);
  const [kind, setKind] = useState<"mcp" | "openapi" | "graphql">("mcp");
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<{ readonly field: "url" | "name"; readonly line: string } | null>(null);
  const urlProblem = customAppUrlProblem(url);
  const submit = async () => {
    setTouched(true);
    if (kind !== "mcp" || urlProblem || name.trim().length === 0) return;
    setBusy(true);
    setError(null);
    const on = await appsOnNow();
    if (!on.ok) {
      setBusy(false);
      return setError({ field: "url", line: on.error });
    }
    const result = await addCustomApp(name, url);
    setBusy(false);
    if (!result.ok) return setError({ field: result.code === "name_taken" || result.code === "slug_granted" ? "name" : "url", line: result.code === "name_taken" ? urlErrorLine("name_taken", { name: name.trim() }) : addAppErrorText(result) });
    const listed = await readConnectorCatalog();
    const app = listed?.apps.find((candidate) => candidate.id === result.value.app.id) ?? null;
    if (result.value.app.needsAccount && app !== null) return openConnectApps({ kind: "detail", key: `app:${app.id}` });
    openConnectApps({ kind: "grid" }, { focus: `app:${result.value.app.id}`, notice: `Added ${result.value.app.name}. It needs no sign-in.${result.value.localOrigin ? ` ${localOriginLine(result.value.localOrigin)}` : ""}` });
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
      <h3 className="text-base font-semibold text-strong">Add your own app</h3>
      <Field error={error?.field === "url" ? error.line : touched || url.length > 8 ? urlProblem : null} hint="Use https://, or http:// for an app on this computer." label="Address">
        {(id) => (
          <Input
            autoCapitalize="none"
            autoComplete="off"
            data-testid="url-address"
            id={id}
            inputMode="url"
            maxLength={2048}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setUrl(next);
              if (!named) setName(nameFromUrl(next));
            }}
            placeholder="https://example.com/mcp"
            spellCheck={false}
            value={url}
          />
        )}
      </Field>
      <Field error={error?.field === "name" ? error.line : touched && name.trim().length === 0 ? "Give it a name." : null} label="Name">
        {(id) => (
          <Input
            autoComplete="off"
            data-testid="url-name"
            id={id}
            maxLength={120}
            onChange={(event) => {
              setNamed(true);
              setName(event.currentTarget.value);
            }}
            value={name}
          />
        )}
      </Field>
      <div className="grid gap-2">
        <ToggleGroup aria-label="Kind" onValueChange={(value) => value[0] && setKind(value[0] as typeof kind)} value={[kind]} variant="pill">
          <Toggle data-testid="url-kind-mcp" value="mcp">
            MCP
          </Toggle>
          <Toggle data-testid="url-kind-openapi" value="openapi">
            OpenAPI
          </Toggle>
          <Toggle data-testid="url-kind-graphql" value="graphql">
            GraphQL
          </Toggle>
        </ToggleGroup>
        {kind !== "mcp" ? (
          <p className="text-xs text-muted-foreground" data-testid="url-kind-soon">
            OpenBots can't add OpenAPI or GraphQL apps yet.
          </p>
        ) : null}
      </div>
      <div className="flex justify-end">
        <Button data-testid="url-add" disabled={busy || kind !== "mcp"} type="submit">
          {busy ? <Spinner className="size-4" /> : null} {busy ? "Checking the server…" : "Add app"}
        </Button>
      </div>
    </form>
  );
}
