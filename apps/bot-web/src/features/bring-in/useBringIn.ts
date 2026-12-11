/**
 * The bring-in flow, shared by the page (`/bring-in`) and the first-run offer (`BringInOffer`):
 * idle → looking (the launcher reads the homes, on this tap only) → preview (the plan) → bringing
 * → done (what came over, with Undo). Instructions and memories go to the keeper: the primary Bot,
 * else the oldest one.
 */
import type { BotRecord } from "@open-bots/bot-kit/bots";
import { primaryBotSlug } from "@open-bots/bot-kit/bots";
import { integrityOf } from "@open-bots/bot-kit/domain";
import { planBringIn, type BringInOutcome, type ImportLedger, type ImportPlan, type ImportRun, type Keeper } from "@open-bots/bot-kit/importer";
import { useCallback, useMemo, useRef, useState } from "react";

import { CREATED_WITH } from "../../app/version";
import { launcherControlClient } from "../../connection/control";
import { createBot, deleteBot, knownBotRoots, lastBotRecord, refreshBotDirectory, restartSessionsForEdit, useBotDirectory } from "../../lib/bots";
import { errorSentence } from "../../lib/errorSentence";
import { useBotProviderChoices } from "../bots/providers";
import { applyPlan, undoRun, type Undone } from "./apply";

export type BringInState =
  | { readonly step: "idle" }
  | { readonly step: "looking" }
  | { readonly step: "preview"; readonly plan: ImportPlan; readonly ledger: ImportLedger }
  | { readonly step: "bringing"; readonly plan: ImportPlan }
  | { readonly step: "done"; readonly outcome: BringInOutcome; readonly run: ImportRun }
  | { readonly step: "undoing" }
  | { readonly step: "undone"; readonly undone: Undone }
  | { readonly step: "error"; readonly error: string };

/** The Bot that keeps instructions and memories: the starred one, else the oldest. */
export function keeperOf(records: ReadonlyArray<BotRecord>): BotRecord | null {
  const states = records.flatMap((record) => (record.state === null ? [] : [record.state]));
  const starred = primaryBotSlug(states);
  const found = starred === null ? undefined : records.find((record) => record.slug === starred);
  if (found !== undefined) return found;
  return [...records].filter((record) => record.state !== null).sort((a, b) => a.state!.createdAt.localeCompare(b.state!.createdAt))[0] ?? null;
}

const runId = () => `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function useBringIn() {
  const directory = useBotDirectory();
  const providers = useBotProviderChoices(directory.environmentId);
  const [state, setState] = useState<BringInState>({ step: "idle" });
  const busy = useRef(false);
  const keeper = useMemo(() => keeperOf(directory.records), [directory.records]);
  // Its spec may not be read yet (the directory reads bot.json lazily): its project's title is its name too.
  const keeperName = keeper === null ? null : (keeper.spec?.name ?? keeper.project?.title ?? null);
  const ready = directory.status === "ready" && directory.environmentId !== null && directory.root !== null && providers.defaultModel !== null;
  const why = directory.status !== "ready" ? null : providers.defaultModel === null ? "Pick a model for new Bots in Settings first." : null;

  const look = useCallback(async () => {
    const control = launcherControlClient();
    if (busy.current || control === null || !ready || providers.defaultModel === null || directory.root === null) return;
    busy.current = true;
    setState({ step: "looking" });
    try {
      const [scan, ledger] = await Promise.all([control.importer.scan(), control.importer.ledger()]);
      if (!scan.ok) return setState({ step: "error", error: scan.error });
      if (!ledger.ok) return setState({ step: "error", error: ledger.error });
      let keeperFiles: ReadonlyArray<string> = [];
      if (keeper !== null) {
        const listed = await control.memoryFiles(keeper.slug);
        keeperFiles = listed.ok ? listed.value.files.map((file) => file.path) : [];
      }
      const keeperView: Keeper | null = keeper === null ? null : { slug: keeper.slug, name: keeperName ?? keeper.slug, files: keeperFiles };
      const plan = planBringIn({
        scan: scan.value,
        ledger: ledger.value,
        keeper: keeperView,
        bots: directory.records.map((record) => record.slug),
        model: providers.defaultModel,
        context: { root: directory.root, taken: directory.taken, now: new Date().toISOString(), createdWith: CREATED_WITH, driver: providers.driverOf(providers.defaultModel.instanceId) },
        usedColors: directory.records.flatMap((record) => (record.spec ? [record.spec.avatar.color] : [])),
      });
      setState({ step: "preview", plan, ledger: ledger.value });
    } catch (cause) {
      setState({ step: "error", error: errorSentence(cause) });
    } finally {
      busy.current = false;
    }
  }, [directory.records, directory.root, directory.taken, keeper, keeperName, providers, ready]);

  const bring = useCallback(async (plan: ImportPlan) => {
    const control = launcherControlClient();
    const environmentId = directory.environmentId;
    if (busy.current || control === null || environmentId === null) return;
    busy.current = true;
    setState({ step: "bringing", plan });
    try {
      const { run, outcome } = await applyPlan(plan, {
        runId: runId(),
        now: new Date().toISOString(),
        createBot: (botPlan) => createBot({ environmentId, control, plan: botPlan }),
        writeNote: (note) => control.importer.writeNote(note),
        record: (entry) => control.importer.record(entry),
        restartKeeper: async (slug) => {
          await restartSessionsForEdit(slug, "MEMORY.md", environmentId).catch(() => null);
        },
      });
      await refreshBotDirectory(control).catch(() => undefined);
      setState({ step: "done", outcome, run });
    } catch (cause) {
      setState({ step: "error", error: errorSentence(cause) });
    } finally {
      busy.current = false;
    }
  }, [directory.environmentId]);

  const undo = useCallback(async (run: ImportRun) => {
    const control = launcherControlClient();
    const environmentId = directory.environmentId;
    if (busy.current || control === null || environmentId === null) return;
    busy.current = true;
    setState({ step: "undoing" });
    try {
      await refreshBotDirectory(control).catch(() => undefined);
      // "Unchanged since the import" compares bot.json with what was installed. The directory reads
      // bot.json lazily (and a read that failed stays empty until the tab is focused), so a Bot it
      // has no copy of is read here, through the launcher.
      const readBack = new Map<string, string>();
      for (const entry of run.made) {
        if (entry.kind !== "bot") continue;
        const known = lastBotRecord(entry.slug)?.record ?? directory.records.find((record) => record.slug === entry.slug) ?? null;
        if (known === null || known.botJsonIntegrity !== null) continue;
        const spec = await control.botSpec(entry.slug);
        if (spec.ok) readBack.set(entry.slug, integrityOf(spec.value.contents));
      }
      const undone = await undoRun(run, {
        record: (slug) => {
          const record = lastBotRecord(slug)?.record ?? directory.records.find((candidate) => candidate.slug === slug) ?? null;
          const integrity = readBack.get(slug);
          return record !== null && record.botJsonIntegrity === null && integrity !== undefined ? { ...record, botJsonIntegrity: integrity } : record;
        },
        deleteBot: (record) => deleteBot({ environmentId, control, record, roots: knownBotRoots(environmentId) ?? directory.roots }),
        removeNote: (note) => control.importer.removeNote(note),
        forgetMade: (id, keys) => control.importer.forgetMade(id, keys),
        forget: (id) => control.importer.forget(id),
        restartKeeper: async (slug) => {
          await restartSessionsForEdit(slug, "MEMORY.md", environmentId).catch(() => null);
        },
      });
      await refreshBotDirectory(control).catch(() => undefined);
      setState({ step: "undone", undone });
    } catch (cause) {
      setState({ step: "error", error: errorSentence(cause) });
    } finally {
      busy.current = false;
    }
  }, [directory.environmentId, directory.records, directory.roots]);

  const reset = useCallback(() => setState({ step: "idle" }), []);
  return { state, look, bring, undo, reset, ready, why, keeper, keeperName, directory };
}
