/** Ways a new Bot starts: Bring in from Claude Code and Codex, and "Describe a Bot". */
import type { ImportLedger, ImportRun, ImportScan } from "../importer/types.ts";
import { record, text } from "./shape.ts";
import type { ControlResult, Transport } from "./transport.ts";

/** The control client's calls for this area (`makeControlClient` composes them). */
export function importerCalls({ segment, call, cast }: Transport) {
  return {
    /**
     * Bring in from Claude Code and Codex (docs/design/import.md; the computer only). `scan` reads
     * the agent homes once, on the owner's tap; the ledger records what each run made, for a second
     * run and for Undo; notes are memory files the launcher writes into a Bot with their MEMORY.md line.
     */
    importer: {
      scan: () => cast<ImportScan>("POST", "/v1/import/scan", { json: {} }),
      ledger: () => cast<ImportLedger>("GET", "/v1/import/ledger"),
      record: (run: ImportRun) => cast<ImportLedger>("POST", "/v1/import/runs", { json: run }),
      forget: (runId: string) => cast<ImportLedger>("DELETE", `/v1/import/runs/${segment(runId)}`),
      forgetMade: (runId: string, keys: ReadonlyArray<string>) => cast<ImportLedger>("DELETE", `/v1/import/runs/${segment(runId)}/made`, { json: { keys } }),
      writeNote: (note: { readonly slug: string; readonly path: string; readonly contents: string; readonly line: string }) =>
        cast<{ readonly path: string; readonly integrity: string }>("POST", "/v1/import/notes", { json: note }),
      removeNote: (note: { readonly slug: string; readonly path: string; readonly integrity: string; readonly line: string }) =>
        cast<{ readonly removed: boolean; readonly reason?: "changed" | "missing" }>("POST", "/v1/import/notes/remove", { json: note }),
    },
    /**
     * "Describe a Bot" (research 23 §3(c)): the launcher runs ONE model turn on the server's text
     * generation, in a throwaway chat it deletes, and returns the reply as the model wrote it (turn
     * it into a draft with bots `parseDescribeReply`). 400/413 for the text (bots
     * `describeTextProblem`), 409 while another draft is being written, 502 when the model didn't
     * answer, 503 when the launcher can't reach the server's text generation. Computer only.
     */
    drafts: {
      write: async (text: string): Promise<ControlResult<{ readonly reply: string; readonly model: { readonly instanceId: string; readonly model: string } }>> => {
        const result = await call("POST", "/v1/drafts", { json: { text } });
        if (!result.ok) return result;
        const value = record(result.value);
        const model = record(value.model);
        if (typeof value.reply !== "string" || value.reply.trim() === "") return { ok: false, status: 502, error: "The model didn't answer: the reply was empty.", code: "no_answer" };
        return { ok: true, value: { reply: value.reply, model: { instanceId: typeof model.instanceId === "string" ? model.instanceId : "", model: typeof model.model === "string" ? model.model : "" } } };
      },
    },
  };
}
