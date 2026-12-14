/** Ways a new Bot starts: Bring in from Claude Code and Codex, and "Describe a Bot". */
import { FOUND_KINDS, type FoundItem, type FoundMeta, IMPORT_TOOLS, type ImportLedger, type ImportRun, type ImportScan, type MadeEntry, SKIP_REASONS, UNREAD_REASONS, type UnreadFile } from "../importer/types.ts";
import { arrayOf, bool, decodeWith, type Guard, int, literal, optional, or, shape, str } from "./decode.ts";
import { record, text } from "./shape.ts";
import type { ControlResult, Transport } from "./transport.ts";

// ---------------------------------------------------------------- decoders (Transport.decoded)

const tool = literal(...IMPORT_TOOLS);
const isFoundItem = shape<FoundItem>()({
  key: str,
  tool,
  kind: literal(...FOUND_KINDS),
  path: str,
  hash: str,
  name: str,
  description: optional(str),
  text: optional(str),
  cut: optional(bool),
  secretKinds: arrayOf(str),
  meta: shape<FoundMeta>()({
    color: optional(str),
    model: optional(str),
    memoryType: optional(str),
    project: optional(str),
    dropped: optional(arrayOf(str)),
    imports: optional(int),
    transport: optional(literal("stdio", "http", "sse", "ws", "unknown")),
    target: optional(str),
    secrets: optional(int),
    scope: optional(str),
    disabled: optional(bool),
  }),
  skip: optional(literal(...SKIP_REASONS)),
});
type MadeOf<K extends MadeEntry["kind"]> = Extract<MadeEntry, { readonly kind: K }>;
const isMade: Guard<MadeEntry> = or(
  shape<MadeOf<"bot">>()({ kind: literal("bot"), key: str, hash: str, slug: str }),
  shape<MadeOf<"note">>()({
    kind: literal("note"),
    key: str,
    hash: str,
    slug: str,
    path: str,
    integrity: str,
    line: str,
    items: arrayOf(shape<MadeOf<"note">["items"][number]>()({ key: str, hash: str })),
  }),
);
const importer = {
  scan: decodeWith(
    shape<ImportScan>()({
      scanVersion: literal(1),
      tools: arrayOf(shape<ImportScan["tools"][number]>()({ tool, found: bool })),
      items: arrayOf(isFoundItem),
      unread: arrayOf(shape<UnreadFile>()({ tool, path: str, reason: literal(...UNREAD_REASONS) })),
    }),
  ),
  ledger: decodeWith(shape<ImportLedger>()({ version: literal(1), runs: arrayOf(shape<ImportRun>()({ id: str, at: str, made: arrayOf(isMade) })) })),
  note: decodeWith(shape<{ readonly path: string; readonly integrity: string }>()({ path: str, integrity: str })),
  noteRemoved: decodeWith(shape<{ readonly removed: boolean; readonly reason?: "changed" | "missing" }>()({ removed: bool, reason: optional(literal("changed", "missing")) })),
};

/** The control client's calls for this area (`makeControlClient` composes them). */
export function importerCalls({ segment, call, decoded }: Transport) {
  return {
    /**
     * Bring in from Claude Code and Codex (docs/design/import.md; the computer only). `scan` reads
     * the agent homes once, on the owner's tap; the ledger records what each run made, for a second
     * run and for Undo; notes are memory files the launcher writes into a Bot with their MEMORY.md line.
     */
    importer: {
      scan: () => decoded(call("POST", "/v1/import/scan", { json: {} }), importer.scan),
      ledger: () => decoded(call("GET", "/v1/import/ledger"), importer.ledger),
      record: (run: ImportRun) => decoded(call("POST", "/v1/import/runs", { json: run }), importer.ledger),
      forget: (runId: string) => decoded(call("DELETE", `/v1/import/runs/${segment(runId)}`), importer.ledger),
      forgetMade: (runId: string, keys: ReadonlyArray<string>) => decoded(call("DELETE", `/v1/import/runs/${segment(runId)}/made`, { json: { keys } }), importer.ledger),
      writeNote: (note: { readonly slug: string; readonly path: string; readonly contents: string; readonly line: string }) =>
        decoded(call("POST", "/v1/import/notes", { json: note }), importer.note),
      removeNote: (note: { readonly slug: string; readonly path: string; readonly integrity: string; readonly line: string }) =>
        decoded(call("POST", "/v1/import/notes/remove", { json: note }), importer.noteRemoved),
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
