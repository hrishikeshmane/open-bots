/**
 * Settings › Notifications › Push to your phone, sent by the launcher (`~/lib/push`): to this
 * device by Web Push (DevicePush.tsx), and through ntfy, whose server, topic and optional token are
 * typed and saved together. What gets pushed (the events, quiet hours, the hourly limit, per-Bot
 * mutes) is shared by both and saves at once. The ntfy token is write-only here: the launcher
 * answers `tokenSet`, never the value.
 */
import {
  botPushOn,
  generateTopic,
  NTFY_HONEST_COPY,
  NTFY_PUBLIC_SERVER,
  pushRefusalText,
  quietHoursText,
  serverOrigin,
  topicWarning,
  withBotPush,
  type NotificationsInfo,
  type PushConfigInput,
} from "@open-bots/bot-kit/notify";
import { BotAvatar } from "@open-bots/bot-ui/avatar/BotAvatar";
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { MoonIcon, RefreshCwIcon, SendIcon } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";

import { useBotDirectory } from "../../lib/bots";
import { botName } from "../../lib/bots/knownNames";
import { useProactive } from "../../lib/proactive";
import { savePush, sendTestPush, usePush, type PushResult } from "../../lib/push";
import { PHONE_HIT, PHONE_INPUT } from "../connection/ui";
import { DevicePushRows, GroupLabel } from "./DevicePush";
import { QuietDayLine } from "./QuietDayLine";
import { ProactiveRows } from "./ProactiveSettings";
import { Fold, NEEDS_CONTROLS, NEEDS_UPDATE, PILL, Row, SECONDARY, SELECT, Section, SwitchRow } from "./rows";
import { useIsPhoneCredential } from "../../connection/control";
import { LocalOnlyNote } from "../connection/LocalOnly";

const LIMITS = [1, 3, 6, 12, 30, 60] as const;

/** A refusal shown under its field: the sentence, and the launcher's code and reason for tests. */
interface FieldError {
  readonly text: string;
  readonly code?: string | undefined;
  readonly reason?: string | undefined;
}

/** The form's own line under the connection fields: a save or test result, or a refusal of no one field. */
interface FormMessage extends FieldError {
  readonly tone: "ok" | "warn";
}

function Field(props: { readonly label: string; readonly hint?: ReactNode; readonly error?: FieldError | null; readonly children: (id: string) => ReactNode; readonly trailing?: ReactNode }) {
  const id = useId();
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      {/* One label height for every field, so a label with a button beside it (Topic's Generate) lines up with the rest. */}
      <div className="flex h-5 items-center gap-2">
        <label className="text-xs font-medium text-foreground" htmlFor={id}>
          {props.label}
        </label>
        {props.trailing ? <span className="ms-auto">{props.trailing}</span> : null}
      </div>
      {props.children(id)}
      {props.error ? (
        <p className="text-xs text-error-foreground" data-code={props.error.code} data-reason={props.error.reason} data-testid="push-field-error" role="alert">
          {props.error.text}
        </p>
      ) : props.hint ? (
        <p className="text-xs text-faint">{props.hint}</p>
      ) : null}
    </div>
  );
}

const ago = (iso: string, now: number) => {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} hr ago` : `${Math.round(hours / 24)} ${Math.round(hours / 24) === 1 ? "day" : "days"} ago`;
};

/** One line about delivery: what the worker does, the last push, the day's counts. */
function statusLine(info: NotificationsInfo, now: number): { readonly text: string; readonly tone: "ok" | "warn" | "muted" } {
  const last = info.lastSent;
  const counts = info.counts.sentLastDay > 0 || info.counts.suppressedLastDay > 0 ? ` · ${info.counts.sentLastDay} in the last day${info.counts.suppressedLastDay > 0 ? `, ${info.counts.suppressedLastDay} held back by the hourly limit` : ""}` : "";
  if (!info.configured) return { text: last ? `Off · last ${last.test ? "test" : "push"} ${last.ok ? "sent" : "failed"} ${ago(last.at, now)}` : "Off", tone: "muted" };
  if (info.worker.state === "unavailable") return { text: `Not sending: ${info.worker.detail ?? "the notifier can't run"}`, tone: "warn" };
  if (last && !last.ok) return { text: `The last ${last.test ? "test" : "push"} failed ${ago(last.at, now)}: ${last.error ?? "unknown error"}`, tone: "warn" };
  if (info.worker.state === "reconnecting") return { text: `Reconnecting to the server…${counts}`, tone: "warn" };
  if (info.worker.state === "not-managed") return { text: "Saved. This test setup sends no pushes; your computer's OpenBots does.", tone: "muted" };
  const lastText = last ? ` · last ${last.test ? "test" : "push"} ${ago(last.at, now)}` : "";
  return { text: `${info.worker.state === "running" ? "On: watching your Bots" : "Starting…"}${lastText}${counts}`, tone: "ok" };
}

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** The connection form: server, topic, token, the LAN opt-in; Save and Send test. */
function ConnectionForm(props: { readonly info: NotificationsInfo; readonly onResult: (message: FormMessage | null) => void }) {
  const { config, tokenSet } = props.info;
  const [server, setServer] = useState(config.server);
  const [topic, setTopic] = useState(config.topic);
  const [token, setToken] = useState("");
  const [allowPrivate, setAllowPrivate] = useState(config.allowPrivateNetwork);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [errors, setErrors] = useState<{ readonly server?: FieldError; readonly topic?: FieldError; readonly token?: FieldError }>({});
  // A refusal is about the value the launcher saw: it goes as soon as that field changes (Save checks again).
  const clearError = (field: "server" | "topic" | "token") => setErrors((current) => (current[field] === undefined ? current : { ...current, [field]: undefined }));
  // A save elsewhere (another tab) moves the saved values; keep what the user is typing.
  useEffect(() => setServer((value) => (value === "" ? config.server : value)), [config.server]);
  const dirty = server.trim() !== config.server || topic.trim() !== config.topic || token.trim() !== "" || allowPrivate !== config.allowPrivateNetwork;
  const warning = topicWarning(topic);
  const fail = (result: Extract<PushResult<unknown>, { ok: false }>) => {
    // The launcher's code and reason say which field it refused and why (bot-kit `pushRefusalText`);
    // a delivery failure is no field's.
    const refusal = pushRefusalText(result);
    const shown: FieldError = { text: refusal.text, code: result.code, reason: result.reason };
    setErrors(refusal.field ? { [refusal.field]: shown } : {});
    props.onResult(refusal.field ? null : { ...shown, tone: "warn" });
  };
  const save = async (extra: PushConfigInput = {}): Promise<boolean> => {
    setBusy("save");
    setErrors({});
    const patch: PushConfigInput = { server: server.trim() || NTFY_PUBLIC_SERVER, topic: topic.trim(), allowPrivateNetwork: allowPrivate, ...(token.trim() ? { token: token.trim() } : {}), ...extra };
    const result = await savePush(patch);
    setBusy(null);
    if (!result.ok) {
      fail(result);
      return false;
    }
    setToken("");
    setServer(result.value.config.server);
    props.onResult(result.value.warning ? { text: `Saved. ${result.value.warning}`, tone: "warn" } : { text: "Saved.", tone: "ok" });
    return true;
  };
  const test = async () => {
    // Test what is on screen: save it first, and stop if the launcher refuses it.
    if (dirty && !(await save())) return;
    setBusy("test");
    const result = await sendTestPush();
    setBusy(null);
    if (!result.ok) return fail(result);
    props.onResult({ text: "Test push sent. Check the ntfy app on your phone.", tone: "ok" });
  };
  const generate = () => {
    const bytes = new Uint8Array(20);
    crypto.getRandomValues(bytes);
    setTopic(generateTopic(bytes));
    clearError("topic");
  };
  return (
    <div className="grid gap-3 px-3 py-3.5 sm:px-4" data-testid="push-connection">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field error={errors.server ?? null} hint="ntfy.sh, or your own ntfy server." label="Server">
          {(id) => (
            <Input
              aria-invalid={errors.server ? true : undefined}
              autoCapitalize="none"
              autoCorrect="off"
              className={PHONE_INPUT}
              data-testid="push-server"
              id={id}
              inputMode="url"
              onChange={(event) => {
                setServer(event.currentTarget.value);
                clearError("server");
              }}
              placeholder={NTFY_PUBLIC_SERVER}
              spellCheck={false}
              value={server}
            />
          )}
        </Field>
        <Field
          error={errors.topic ?? null}
          hint={warning ? <span className="text-warning-foreground">{warning}</span> : "Subscribe to it in the ntfy app on your phone."}
          label="Topic"
          trailing={
            <button className="inline-flex h-5 items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground touch:-my-3 touch:min-h-11" data-testid="push-generate-topic" onClick={generate} type="button">
              <RefreshCwIcon className="size-3" />
              Generate
            </button>
          }
        >
          {(id) => (
            <Input
              aria-invalid={errors.topic ? true : undefined}
              autoCapitalize="none"
              autoCorrect="off"
              className={PHONE_INPUT}
              data-testid="push-topic"
              id={id}
              maxLength={64}
              onChange={(event) => {
                setTopic(event.currentTarget.value);
                clearError("topic");
              }}
              placeholder="openbots-…"
              spellCheck={false}
              value={topic}
            />
          )}
        </Field>
      </div>
      <Field
        error={errors.token ?? null}
        hint={
          tokenSet && token.trim() === "" && serverOrigin(server || NTFY_PUBLIC_SERVER) !== serverOrigin(config.server) ? (
            <span className="text-warning-foreground" data-testid="push-token-will-clear">
              Saving this server removes the saved token (it was for {serverOrigin(config.server) ?? "the old server"}). Enter one here if the new server needs it.
            </span>
          ) : tokenSet ? (
            "A token is saved. OpenBots keeps it out of Bots' reach and never shows it again."
          ) : (
            "For a protected topic or your own server (ntfy: Account › Access tokens)."
          )
        }
        label="Access token (optional)"
        trailing={
          tokenSet ? (
            <button
              className="text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground touch:min-h-11"
              data-testid="push-remove-token"
              disabled={busy !== null}
              onClick={() => void save({ token: null })}
              type="button"
            >
              Remove token
            </button>
          ) : null
        }
      >
        {(id) => (
          <Input
            aria-invalid={errors.token ? true : undefined}
            autoComplete="off"
            className={PHONE_INPUT}
            data-testid="push-token"
            id={id}
            onChange={(event) => {
              setToken(event.currentTarget.value);
              clearError("token");
            }}
            placeholder={tokenSet ? "Saved · type a new one to replace it" : "tk_…"}
            spellCheck={false}
            type="password"
            value={token}
          />
        )}
      </Field>
      <label className="flex cursor-pointer items-start gap-3 rounded-lg bg-control/50 px-3 py-2.5 touch:min-h-11">
        <Switch
          aria-label="My ntfy server is on my own network"
          checked={allowPrivate}
          className={cn("mt-0.5", PHONE_HIT)}
          data-testid="push-allow-private"
          onCheckedChange={(checked) => {
            setAllowPrivate(checked);
            // It changes which servers are allowed: a server refusal no longer holds.
            clearError("server");
          }}
          size="sm"
        />
        <span className="min-w-0">
          <span className="block text-xs font-medium text-foreground">My ntfy server is on my own network</span>
          <span className="block text-xs text-faint">LAN, Tailscale or this computer. Off, private addresses are refused.</span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button className={PILL} busy={busy === "save"} data-testid="push-save" disabled={!dirty || busy !== null} onClick={() => void save()} size="xs">
          {busy === "save" ? "Saving…" : "Save"}
        </Button>
        <Button className={SECONDARY} busy={busy === "test"} data-testid="push-test" disabled={busy !== null || (config.topic === "" && topic.trim() === "")} onClick={() => void test()} size="xs" variant="ghost">
          <SendIcon />
          {busy === "test" ? "Sending…" : "Send test"}
        </Button>
      </div>
    </div>
  );
}

function BotToggles(props: { readonly info: NotificationsInfo; readonly save: (patch: PushConfigInput) => void }) {
  const directory = useBotDirectory();
  // A phone mutes, never unmutes (quieter only; the launcher refuses the rest).
  const phone = useIsPhoneCredential();
  const bots = directory.records;
  if (directory.status !== "ready" && bots.length === 0) return <Row description="Loading your Bots…" title="Bots" />;
  if (bots.length === 0) return <Row description="Your Bots appear here once you have some." title="Bots" />;
  const names = new Map<string, number>();
  for (const record of bots) names.set(botName(record), (names.get(botName(record)) ?? 0) + 1);
  const muted = bots.filter((record) => !botPushOn(props.info.config, record.slug)).length;
  return (
    <div className="grid gap-1 px-3 py-3 sm:px-4" data-testid="push-bots">
      <div className="flex items-baseline gap-2 pb-1">
        <span className="text-sm font-medium text-foreground">Bots</span>
        <span className="text-xs text-faint">{muted === 0 ? "All push" : `${muted} muted`}</span>
      </div>
      <div className="grid gap-x-6 sm:grid-cols-2">
        {bots.map((record) => {
          const name = botName(record);
          const on = botPushOn(props.info.config, record.slug);
          // Two Bots with one name: the folder slug tells them apart.
          const twin = (names.get(name) ?? 0) > 1;
          return (
            <label className="-mx-2 flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-row-hover max-md:min-h-12" data-slug={record.slug} data-testid="push-bot" key={record.slug}>
              <BotAvatar color={record.spec?.avatar.color ?? null} shape={record.spec?.avatar.shape ?? null} size={22} />
              <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                {name}
                {twin ? <span className="ms-1.5 font-mono text-2xs text-faint">{record.slug}</span> : null}
              </span>
              <span className={cn("text-xs", on ? "text-faint" : "text-muted-foreground")}>{on ? "Pushes" : "Muted"}</span>
              <Switch aria-label={`Push from ${name}`} checked={on} className={PHONE_HIT} disabled={phone && !on} onCheckedChange={(checked) => props.save({ mutedBots: withBotPush(props.info.config, record.slug, checked) })} size="sm" />
            </label>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Quiet hours: the day line over the switch and the two time fields, one draft between them (a drag
 * moves the fields; a field moves the line once it is saved). Every write is the fields' patch.
 */
function QuietHoursGroup(props: { readonly info: NotificationsInfo; readonly save: (patch: PushConfigInput) => void }) {
  const quiet = props.info.config.quietHours;
  // A phone switches quiet hours on, never off or moves them (quieter only).
  const phone = useIsPhoneCredential();
  const locked = phone && quiet.enabled;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [start, setStart] = useState(quiet.start);
  const [end, setEnd] = useState(quiet.end);
  useEffect(() => {
    setStart(quiet.start);
    setEnd(quiet.end);
  }, [quiet.start, quiet.end]);
  const commit = (next: { start?: string; end?: string }) => {
    if ((next.start ?? start) === quiet.start && (next.end ?? end) === quiet.end) return;
    props.save({ quietHours: { ...next, timeZone: zone } });
  };
  return (
    <>
      <QuietDayLine
        draft={{ start, end }}
        editable={!phone}
        onDraft={(next) => {
          setStart(next.start);
          setEnd(next.end);
        }}
        quiet={quiet}
        save={props.save}
      />
      <Row
        control={
          <Switch
            aria-label="Quiet hours"
            checked={quiet.enabled}
            className={PHONE_HIT}
            data-testid="push-quiet"
            disabled={locked}
            onCheckedChange={(checked) => props.save({ quietHours: { enabled: checked, start, end, timeZone: zone } })}
          />
        }
        description={
          quiet.enabled
            ? `${quietHoursText(quiet, zone)}: what still needs you arrives as one push after.`
            : "Hold pushes overnight, then send one."
        }
        // Its group's other rows (Morning brief, Check-ins) carry an icon tile: one title edge.
        icon={MoonIcon}
        id="quiet-hours"
        inline
        // The two times beside the switch on a wide dialog, under the text on a narrow one (Row `beside`).
        beside={
          quiet.enabled && !locked ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground @min-[36rem]/settings-row:justify-end" data-testid="push-quiet-fields">
              <Input aria-label="Quiet from" className={cn("w-32 max-md:w-[8.75rem]", PHONE_INPUT)} data-testid="push-quiet-start" onBlur={() => commit({ start })} onChange={(event) => setStart(event.currentTarget.value)} step={60} type="time" value={start} />
              <span>to</span>
              <Input aria-label="Quiet until" className={cn("w-32 max-md:w-[8.75rem]", PHONE_INPUT)} data-testid="push-quiet-end" onBlur={() => commit({ end })} onChange={(event) => setEnd(event.currentTarget.value)} step={60} type="time" value={end} />
              <span className="text-faint">{quiet.timeZone ?? zone}</span>
            </div>
          ) : null
        }
        testId="push-quiet-row"
        title="Quiet hours"
      >
        {quiet.enabled && locked ? <LocalOnlyNote /> : null}
      </Row>
    </>
  );
}

export function PushSettings() {
  const push = usePush();
  // Read now for ProactiveRows, which are drawn once the push answer is there: a slow launcher is waited for once.
  useProactive();
  // A phone (device token): quieter or saying less only; ntfy's server, topic, the cap and links are the computer's.
  const phone = useIsPhoneCredential();
  const now = useNow();
  const [message, setMessage] = useState<FormMessage | null>(null);
  const info = "value" in push ? push.value : null;
  const save = (patch: PushConfigInput) => {
    void savePush(patch).then((result) => setMessage(result.ok ? null : { text: pushRefusalText(result).text, tone: "warn", code: result.code, reason: result.reason }));
  };
  if (push.status === "no-control") {
    return (
      <Section id="push" title="Push to your phone">
        <Row description={NEEDS_CONTROLS} testId="push-no-control" title="Not on this browser" />
      </Section>
    );
  }
  if (info === null) {
    const old = push.status === "error" && push.httpStatus === 404;
    return (
      <Section id="push" title="Push to your phone">
        <Row description={push.status === "error" ? (old ? NEEDS_UPDATE : push.error) : "Checking…"} title="Push" {...(push.status === "error" ? {} : { testId: "push-loading" })} />
      </Section>
    );
  }
  const status = statusLine(info, now);
  const config = info.config;
  const canEnable = config.topic !== "";
  const events = [config.events.needsYou, config.events.needsYou && config.events.reminders !== false, config.events.replyReady === true, config.events.routineDone, config.events.failed, config.events.limits !== false];
  const muted = info.config.mutedBots?.length ?? 0;
  return (
    <>
      {/* When pushes may come first (settings-plus §1): the day line, then the switch and the two fields. */}
      <Section id="quiet" title="Quiet hours">
        <QuietHoursGroup info={info} save={save} />
        <ProactiveRows />
      </Section>
      {/* This browser: the push most people want (Notifications = push and This device, merged). */}
      <Section id="this-device" title="This device">
        <DevicePushRows info={info} save={save} />
      </Section>
      <Section id="push" title={phone ? "Pushes" : "What pushes say"}>
        {message ? (
          <p className={cn("px-3 py-2.5 text-xs sm:px-4", message.tone === "ok" ? "text-success-foreground" : "text-error-foreground")} data-code={message.code} data-reason={message.reason} data-testid={message.tone === "ok" ? "push-message" : "push-error"} role={message.tone === "ok" ? "status" : "alert"}>
            {message.text}
          </p>
        ) : null}
        <SwitchRow
          checked={config.privacy === "title-only"}
          description={
            config.privacy === "title-only"
              ? phone
                ? "Only the Bot and what happened. Your computer can add a summary."
                : "Only the Bot and what happened: “Chief of Staff needs you”."
              : "Off: a short summary too, never message text or secrets."
          }
          disabled={phone && config.privacy === "title-only"}
          onCheckedChange={(checked) => save({ privacy: checked ? "title-only" : "summary" })}
          testId="push-title-only"
          title="Title only"
        />
      </Section>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5">
      <Fold id="push-events" summary={`${events.filter(Boolean).length} of ${events.length} on`} title="What gets pushed">
        <SwitchRow checked={config.events.needsYou} description="Approvals and questions waiting for you" onCheckedChange={(checked) => save({ events: { needsYou: checked } })} size="sm" disabled={phone && !(config.events.needsYou)} testId="push-event-needsYou" title="A Bot needs you" />
        <SwitchRow
        checked={config.events.needsYou && config.events.reminders !== false}
        description="After 15 minutes and 2 hours, if nobody has seen it"
        disabled={!config.events.needsYou || (phone && !(config.events.needsYou && config.events.reminders !== false))}
        onCheckedChange={(checked) => save({ events: { reminders: checked } })}
        size="sm"
        testId="push-event-reminders"
        title="Remind me when a card still waits"
      />
        <SwitchRow
          checked={config.events.replyReady === true}
          description="Its name only, never the reply"
          onCheckedChange={(checked) => save({ events: { replyReady: checked } })}
          size="sm"
          disabled={phone && !(config.events.replyReady === true)}
          testId="push-event-replyReady"
          title="A Bot replied"
        />
        <SwitchRow checked={config.events.routineDone} description="Scheduled or Run now; silent ones never push" onCheckedChange={(checked) => save({ events: { routineDone: checked } })} size="sm" disabled={phone && !(config.events.routineDone)} testId="push-event-routineDone" title="A routine finished" />
        <SwitchRow
          checked={config.events.failed}
          description="The kind of problem, never the Bot's words"
          onCheckedChange={(checked) => save({ events: { failed: checked } })}
          size="sm"
          disabled={phone && !(config.events.failed)}
          testId="push-event-failed"
          title="A Bot couldn't reply"
        />
        <SwitchRow
          checked={config.events.limits !== false}
          description="A plan limit, or the daily cap paused routines"
          onCheckedChange={(checked) => save({ events: { limits: checked } })}
          size="sm"
          disabled={phone && !(config.events.limits !== false)}
          testId="push-event-limits"
          title="A limit stopped work"
        />
      </Fold>
      <Fold id="push-bots" summary={muted === 0 ? "Every Bot" : `${muted} muted`} title="Per Bot">
        <BotToggles info={info} save={save} />
      </Fold>
      {phone ? null : (
        <>
          <Fold id="push-ntfy" summary={config.enabled ? status.text : "Off"} title="Use your own ntfy server">
            <SwitchRow
              checked={config.enabled}
              description={canEnable ? NTFY_HONEST_COPY : `${NTFY_HONEST_COPY} Save a topic below first.`}
              disabled={!canEnable && !config.enabled}
              onCheckedChange={(checked) => save({ enabled: checked })}
              testId="push-enabled"
              title="Push through ntfy"
            />
            <div className="flex items-start gap-2 px-3 py-2.5 sm:px-4" data-state={info.configured ? info.worker.state : "off"} data-testid="push-status" role="status">
              <span aria-hidden className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", status.tone === "ok" ? "bg-success" : status.tone === "warn" ? "bg-warning" : "bg-faint")} />
              <span className={cn("min-w-0 text-xs", status.tone === "warn" ? "text-warning-foreground" : "text-muted-foreground")}>{status.text}</span>
            </div>
            <ConnectionForm info={info} onResult={setMessage} />
          </Fold>
          <Fold id="push-limits" summary={`At most ${config.maxPerBotPerHour} an hour per Bot`} title="Limits and links">
        <Row
          control={
            <Select onValueChange={(value) => typeof value === "string" && save({ maxPerBotPerHour: Number(value) })} value={String(config.maxPerBotPerHour)}>
              <SelectTrigger aria-label="Pushes per Bot per hour" className={SELECT} data-testid="push-limit" size="sm" variant="ghost">
                <SelectValue>{(value: string) => `${value} an hour`}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {LIMITS.map((limit) => (
                  <SelectItem key={limit} value={String(limit)}>
                    {limit} an hour
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
          description="Per Bot; a burst arrives as one push."
          title="At most"
        />
            <ClickOriginRow info={info} save={save} />
          </Fold>
        </>
      )}
      </div>
    </>
  );
}

/** Where a push's link opens: the launcher's bot-web, or the address this page is on. */
function ClickOriginRow(props: { readonly info: NotificationsInfo; readonly save: (patch: PushConfigInput) => void }) {
  const current = props.info.config.clickOrigin ?? props.info.defaultClickOrigin;
  const here = typeof window === "undefined" ? null : window.location.origin;
  const differs = here !== null && here !== current && /^https?:/.test(here);
  return (
    <Row
      control={
        differs ? (
          <Button className={SECONDARY} data-testid="push-click-here" onClick={() => props.save({ clickOrigin: here })} size="xs" variant="ghost">
            Use this address
          </Button>
        ) : props.info.config.clickOrigin !== null ? (
          <Button className={SECONDARY} onClick={() => props.save({ clickOrigin: null })} size="xs" variant="ghost">
            Reset
          </Button>
        ) : null
      }
      description={
        <>
          <span className="font-mono text-xs" data-testid="push-click-origin">
            {current ?? "nowhere (no OpenBots address)"}
          </span>
          {differs ? <span> · this page is on {here}</span> : null}
        </>
      }
      title="Links open"
    />
  );
}
