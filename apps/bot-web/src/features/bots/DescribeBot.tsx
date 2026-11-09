/**
 * `/bots/new/describe` (research 23 recommendation 2): the owner says what Bot they want, or pastes
 * a page's text; the launcher runs ONE model turn on the chat titles' model (`POST /v1/drafts`,
 * never a Bot's chat), and the reply becomes an ordinary share file through bot-kit
 * `parseDescribeReply` → `parseImport`. The draft then lands in the import preview: lint, notes on
 * what was guessed or left out, routines paused, nothing granted, Create after the owner checks it.
 * Nothing is fetched: a link in the text stays text.
 */
import { DESCRIBE_MAX_CHARS, describeTextProblem, parseDescribeReply, type DescribedDraft } from "@open-bots/bot-kit/bots";
import { Alert, AlertDescription } from "@open-bots/bot-ui/components/alert";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Textarea } from "@open-bots/bot-ui/components/textarea";
import { Link } from "@tanstack/react-router";
import * as Result from "effect/Result";
import { ArrowLeftIcon, OctagonAlertIcon, PencilIcon } from "lucide-react";
import { useState } from "react";

import { CREATED_WITH } from "../../app/version";
import { launcherControlClient } from "../../connection/control";
import { PHONE_TAP } from "../connection/ui";
import { Field } from "./BotForm";
import { ImportPreview } from "./ImportPage";
import { ActionBar, ChordHint, isSubmitChord } from "./parts";

export function DescribeBot() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<DescribedDraft | null>(null);
  const over = text.length > DESCRIBE_MAX_CHARS;

  const write = async () => {
    const control = launcherControlClient();
    if (busy || control === null) return;
    const problem = describeTextProblem(text);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await control.drafts.write(text);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const parsed = parseDescribeReply(result.value.reply, { text, now: new Date().toISOString(), createdWith: CREATED_WITH });
      if (Result.isFailure(parsed)) {
        setError(parsed.failure.message);
        return;
      }
      setDraft(parsed.success);
    } finally {
      setBusy(false);
    }
  };

  if (draft !== null) {
    return (
      <div className="grid gap-4" data-testid="describe-draft">
        <div>
          <Button className={PHONE_TAP} data-testid="describe-edit" onClick={() => setDraft(null)} size="sm" variant="ghost">
            <PencilIcon /> Change the description
          </Button>
        </div>
        <ImportPreview draft items={[{ parsed: draft.parsed, notes: draft.notes, lead: false }]} key={draft.parsed.integrity} source="Described" team={null} />
      </div>
    );
  }

  return (
    <form
      className="grid gap-4"
      data-testid="describe-bot"
      onSubmit={(event) => {
        event.preventDefault();
        void write();
      }}
    >
      <Field
        error={over ? `That's more than ${DESCRIBE_MAX_CHARS.toLocaleString("en-US")} characters; shorten it.` : undefined}
        hint="What it should do, when, and with which apps. You can paste a page's text too; nothing is fetched."
        label="Describe the Bot you want"
        trailing={text.length > DESCRIBE_MAX_CHARS * 0.8 ? <span data-testid="describe-count">{`${text.length.toLocaleString("en-US")} / ${DESCRIBE_MAX_CHARS.toLocaleString("en-US")}`}</span> : undefined}
      >
        {(id) => (
          <Textarea
            autoFocus
            data-testid="describe-text"
            disabled={busy}
            id={id}
            onChange={(event) => setText(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (isSubmitChord(event)) {
                event.preventDefault();
                void write();
              }
            }}
            placeholder="A Bot that preps me for tomorrow's meetings every evening: who's in each one, what we last talked about, and what I should ask."
            rows={8}
            value={text}
          />
        )}
      </Field>
      {error ? (
        <Alert data-testid="describe-error" variant="error">
          <OctagonAlertIcon />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <ActionBar
        className="-mx-8 px-8 max-md:-mx-4 max-md:px-4"
        error={null}
        start={
          <Button className={PHONE_TAP} render={<Link to="/bots/new" />} size="sm" variant="ghost">
            <ArrowLeftIcon /> Templates
          </Button>
        }
      >
        <Button className={PHONE_TAP} data-testid="describe-write" disabled={busy || over || text.trim() === ""} type="submit">
          {busy ? <Spinner className="size-4" /> : null}
          {busy ? "Drafting… (up to a minute)" : "Draft it"}
          {busy ? null : <ChordHint chord="mod+enter" className="border-primary-foreground/20 bg-primary-foreground/12 text-primary-foreground" />}
        </Button>
      </ActionBar>
    </form>
  );
}
