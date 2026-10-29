/**
 * `/bots/$slug/export`: the Bot as a portable `.openbots.json`. Built from bot.json, the Bot's
 * live routines and the knowledge files bot.json lists (only while each still matches the digest
 * recorded at install), so memory, BotState, connector accounts, secrets and chats can't be in
 * it; a secret scan blocks, a personal-data scan warns. Download or copy.
 */
import { useAtomValue } from "@effect/atom-react";
import { buildExport, exportRoutines, specDrift, specGate, type BotRecord } from "@open-bots/bot-kit/bots";
import { Alert, AlertDescription, AlertTitle } from "@open-bots/bot-ui/components/alert";
import { Button } from "@open-bots/bot-ui/components/button";
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { describeSchedule } from "@open-bots/bot-kit/bots";
import { routineTitle } from "@open-bots/bot-kit/routines";
import { Link, useParams } from "@tanstack/react-router";
import { BanIcon, CheckIcon, ClipboardIcon, DownloadIcon, ShieldAlertIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { CREATED_WITH } from "../../app/version";
import { t3 } from "../../connection/client";
import { runCommand } from "../../lib/commands";
import { useRoutineClock } from "../../lib/routineClock";
import { PHONE_HIT, PHONE_TAP } from "../connection/ui";
import { BotAvatar } from "./Avatar";
import { FormSection } from "./BotForm";
import { useBotRecord, type BotDirectory } from "../../lib/bots";
import { DirectoryGate, Notice } from "./parts";

const NEVER = [
  ["Memory", "USER.md, MEMORY.md and memory/: what the Bot learned about you"],
  ["This computer's settings", "where it sits, its labels, routine times, app grants"],
  ["Connected apps", "sign-ins and keys stay on this computer"],
  ["Chats", "every chat stays on this computer"],
  ["Secrets", "the export is refused if it finds one"],
] as const;

export function ExportPage() {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const { directory, record } = useBotRecord(slug);
  return (
    <>
      <PageHeader noDetailsToggle subtitle={record?.spec ? `${record.spec.id} · v${record.spec.version}` : undefined} title={record?.spec ? `Export ${record.spec.name}` : "Export Bot"} />
      <PageBody>
        <DirectoryGate directory={directory}>
          {record?.spec ? (
            <ExportView directory={directory} record={record} />
          ) : directory.status === "loading" ? null : (
            <Notice title={`No Bot called “${slug}”`}>It may have been deleted, or it lives on another server.</Notice>
          )}
        </DirectoryGate>
      </PageBody>
    </>
  );
}

function ExportView(props: { readonly directory: BotDirectory; readonly record: BotRecord }) {
  const { record } = props;
  const spec = record.spec!;
  const routinesState = useAtomValue(t3.routines.listAtom(props.directory.environmentId));
  const live = useMemo(
    () => (record.project ? routinesState.routines.filter((routine) => routine.projectId === record.project?.id) : []),
    [routinesState.routines, record.project],
  );
  // One-time reminders stay home: the launcher's clock knows which routines they are.
  const clockState = useRoutineClock();
  const clockRoutines = "value" in clockState ? clockState.value?.routines : undefined;
  const once = useMemo(
    () => new Set(Object.entries(clockRoutines ?? {}).flatMap(([id, entry]) => (entry.when.kind === "once" ? [id] : []))),
    [clockRoutines],
  );
  const candidates = useMemo(
    () => (routinesState.status === "ready" ? exportRoutines(live, record.state?.routines ?? {}, once) : spec.starterRoutines),
    [routinesState.status, live, record.state, spec.starterRoutines, once],
  );
  const knowledge = useKnowledgeFiles(props.directory, record);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [copied, setCopied] = useState(false);
  const routines = candidates.filter((routine) => !excluded.has(routine.id));
  // Export only what this install wrote: bot.json changed elsewhere could carry memory out.
  const drift = specDrift(record);
  const blocked = specGate(record, "export");
  const result = useMemo(
    () => buildExport({ spec, routines, ...(knowledge === null ? {} : { knowledge }), now: new Date().toISOString(), createdWith: CREATED_WITH }),
    // `routines` is derived from these.
    [spec, candidates, excluded, knowledge],
  );
  const reading = spec.knowledge.length > 0 && knowledge === null;

  const download = () => {
    if (!result.ok || blocked !== null || reading) return;
    const url = URL.createObjectURL(new Blob([result.text], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = result.fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };
  const copy = async () => {
    if (!result.ok || blocked !== null || reading) return;
    await navigator.clipboard.writeText(result.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1_500);
  };

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 overflow-x-hidden" data-testid="export-view">
      <div className="flex items-center gap-3 px-1">
        <BotAvatar color={spec.avatar.color} shape={spec.avatar.shape} size={40} />
        <div className="min-w-0">
          <div className="truncate text-[15px] font-semibold text-strong">{spec.name}</div>
          <div className="truncate text-[13px] text-muted-foreground">{spec.description || "No description."}</div>
        </div>
      </div>

      {blocked !== null ? (
        <Alert data-testid="export-drift" variant="error">
          <ShieldAlertIcon />
          <AlertTitle>{drift === "changed" ? "Not exported: bot.json was changed outside OpenBots" : "Not exported: OpenBots didn't write this bot.json"}</AlertTitle>
          <AlertDescription>
            Whatever changed it could have copied the Bot's memory into its persona. Check the persona in{" "}
            <Link className="underline" params={{ slug: record.slug }} to="/bots/$slug/edit">
              Edit
            </Link>{" "}
            and save it; then it can be exported.
          </AlertDescription>
        </Alert>
      ) : !result.ok ? (
        <Alert data-testid="export-blocked" variant="error">
          <ShieldAlertIcon />
          <AlertTitle>Not exported: it contains what looks like a secret</AlertTitle>
          <AlertDescription>
            {result.secrets.map((finding) => `${finding.kind} in ${finding.path.replace(/^\$\./, "")}`).join("; ")}. Remove it in{" "}
            <Link className="underline" params={{ slug: record.slug }} to="/bots/$slug/edit">
              Edit
            </Link>{" "}
            and export again.
          </AlertDescription>
        </Alert>
      ) : result.warnings.length > 0 ? (
        <Alert data-testid="export-warnings" variant="warning">
          <TriangleAlertIcon />
          <AlertTitle>Check before you share</AlertTitle>
          <AlertDescription>
            {result.warnings.map((finding) => `${finding.kind} in ${finding.path.replace(/^\$\./, "")}`).join("; ")}.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <FormSection inset title="Included">
          <ul className="grid gap-1.5 text-[13px] max-md:text-[15px]">
            <Included>Identity: name, description, avatar</Included>
            <Included>Persona: operating rules and soul</Included>
            <Included>{spec.requiredConnectors.length} suggested app{spec.requiredConnectors.length === 1 ? "" : "s"} (requests only)</Included>
            {spec.knowledge.length > 0 && result.ok ? (
              <Included>
                <span data-testid="export-knowledge">
                  {spec.knowledge.length - result.omitted.length} of {spec.knowledge.length} knowledge file{spec.knowledge.length === 1 ? "" : "s"}
                  {result.omitted.length > 0 ? ` (left out, changed since install: ${result.omitted.join(", ")})` : ""}
                </span>
              </Included>
            ) : null}
          </ul>
          <div className="grid gap-1">
            <div className="pt-1 text-xs font-medium text-muted-foreground">Routines, paused when imported</div>
            {candidates.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">No routines.</p>
            ) : (
              candidates.map((routine) => (
                <label className="flex items-start gap-2.5 rounded-lg py-1 text-[13px] max-md:min-h-11 max-md:text-[15px]" key={routine.id}>
                  <Checkbox
                    checked={!excluded.has(routine.id)}
                    className={`mt-0.5 ${PHONE_HIT}`}
                    data-testid={`export-routine-${routine.id}`}
                    onCheckedChange={(checked) =>
                      setExcluded((current) => {
                        const next = new Set(current);
                        if (checked) next.delete(routine.id);
                        else next.add(routine.id);
                        return next;
                      })
                    }
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-strong">{routineTitle(routine.title)}</span>
                    <span className="block text-xs text-muted-foreground">{describeSchedule(routine.schedule)}</span>
                  </span>
                </label>
              ))
            )}
          </div>
        </FormSection>
        <FormSection inset title="Never included">
          <ul className="grid gap-2 text-[13px] max-md:text-[15px]" data-testid="export-never">
            {NEVER.map(([title, detail]) => (
              <li className="grid grid-cols-[16px_minmax(0,1fr)] gap-2" key={title}>
                <BanIcon className="mt-0.5 size-3.5 text-faint" />
                <span>
                  <span className="font-medium text-strong">{title}</span> <span className="text-muted-foreground">· {detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </FormSection>
      </div>

      {result.ok && blocked === null ? (
        <FormSection inset
          aside={<span className="font-mono text-[11px]">{(result.text.length / 1024).toFixed(1)} KiB</span>}
          title="File"
        >
          <div className="grid gap-1 text-[13px]">
            <code className="font-mono text-[12.5px] break-all text-strong" data-testid="export-file-name">
              {result.fileName}
            </code>
            <code className="font-mono text-[11.5px] break-all text-muted-foreground" data-testid="export-integrity" title="sha256 of the canonical spec: the importer checks it">
              {result.file.integrity}
            </code>
          </div>
          <details className="group">
            <summary className="cursor-pointer text-xs text-muted-foreground select-none hover:text-foreground max-md:flex max-md:min-h-11 max-md:items-center max-md:text-[15px]">
              Show JSON
            </summary>
            <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-control p-3 font-mono text-[11.5px] leading-relaxed text-text" data-testid="export-json">
              {result.text}
            </pre>
          </details>
          <div className="flex flex-wrap gap-2">
            <Button className={PHONE_TAP} data-testid="export-download" disabled={reading} onClick={download} type="button">
              <DownloadIcon /> Download
            </Button>
            <Button className={PHONE_TAP} data-testid="export-copy" disabled={reading} onClick={() => void copy()} type="button" variant="outline">
              {copied ? <CheckIcon /> : <ClipboardIcon />}
              {copied ? "Copied" : "Copy JSON"}
            </Button>
          </div>
        </FormSection>
      ) : null}
    </div>
  );
}

const Included = (props: { readonly children: ReactNode }) => (
  <li className="grid grid-cols-[16px_minmax(0,1fr)] gap-2">
    <CheckIcon className="mt-0.5 size-3.5 text-success" />
    <span className="text-text">{props.children}</span>
  </li>
);

/**
 * The Bot folder's knowledge files bot.json lists, read through the server (path → contents, null
 * when unreadable), or null while reading. buildExport carries each only if it still matches its
 * digest.
 */
function useKnowledgeFiles(directory: BotDirectory, record: BotRecord): Readonly<Record<string, string | null>> | null {
  const paths = record.spec?.knowledge ?? [];
  const key = paths.join("\n");
  const root = record.project?.workspaceRoot ?? null;
  const [files, setFiles] = useState<Readonly<Record<string, string | null>> | null>(paths.length === 0 ? {} : null);
  useEffect(() => {
    if (paths.length === 0) {
      setFiles({});
      return;
    }
    if (root === null || directory.environmentId === null) return;
    let live = true;
    setFiles(null);
    const environmentId = directory.environmentId;
    void Promise.all(
      paths.map(async (path) => {
        const read = await runCommand(t3.files.read, { environmentId, workspaceRoot: root, path });
        return [path, read.ok ? read.value.contents : null] as const;
      }),
    ).then((entries) => {
      if (live) setFiles(Object.fromEntries(entries));
    });
    return () => {
      live = false;
    };
    // `key` stands for `paths`.
  }, [key, root, directory.environmentId]);
  return files;
}
