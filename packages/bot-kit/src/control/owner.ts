/** The owner's name, the answer to the bring-in offer and the per-Bot permission levels. */
import { type PermissionLevel, type PermissionsView, parsePermissions } from "../permissions/index.ts";
import { decodeWith, literal, nullable, shape } from "./decode.ts";
import { record } from "./shape.ts";
import type { ControlResult, Transport } from "./transport.ts";

/** `GET`/`PUT /v1/owner`: the owner's name, null when none is set (or the answer has no string). */
function ownerResult(result: ControlResult<unknown>): ControlResult<{ readonly name: string | null; readonly openBotMade: boolean }> {
  if (!result.ok) return result;
  const { name, openBotMade } = record(result.value);
  return { ok: true, value: { name: typeof name === "string" && name.trim() !== "" ? name : null, openBotMade: openBotMade === true } };
}

/** The first run's offer to bring in from Claude Code and Codex: "Not now", or something came over. */
export type BringInAnswer = "not_now" | "brought";
export interface BringInRecord {
  /** null: not answered on this install (a browser may still have an answer of its own from before). */
  readonly answer: BringInAnswer | null;
}
const bringInRecord = decodeWith(shape<BringInRecord>()({ answer: nullable(literal("not_now", "brought")) }));

/** The control client's calls for this area (`makeControlClient` composes them). */
export function ownerCalls({ call, decoded }: Transport) {
  return {
    /**
     * The owner's name (Settings › General › Your name): one for the install, kept by the launcher
     * so the phone and the computer agree. null: none set. `set` sends it as typed; the launcher
     * trims it, makes blank null and refuses one over 60 characters or with a control character.
     * `openBotMade`: the install's first Bot was made once (false from a launcher that doesn't say).
     */
    owner: {
      get: async (): Promise<ControlResult<{ readonly name: string | null; readonly openBotMade: boolean }>> => ownerResult(await call("GET", "/v1/owner")),
      set: async (name: string | null): Promise<ControlResult<{ readonly name: string | null; readonly openBotMade: boolean }>> => ownerResult(await call("PUT", "/v1/owner", { json: { name } })),
      /**
       * `GET`/`PUT /v1/owner/bring-in`: the answer to the bring-in offer, one for the install, so
       * another browser isn't asked again. A phone may read it; only the computer records one.
       * "brought" stays once given (a later "not_now" answers "brought").
       */
      bringIn: {
        get: (): Promise<ControlResult<BringInRecord>> => decoded(call("GET", "/v1/owner/bring-in"), bringInRecord),
        set: (answer: BringInAnswer): Promise<ControlResult<BringInRecord>> => decoded(call("PUT", "/v1/owner/bring-in", { json: { answer } }), bringInRecord),
      },
    },
    /** Per-Bot permission levels (Settings › Permissions): the default and each Bot's own level. */
    permissions: {
      get: async (): Promise<ControlResult<PermissionsView>> => {
        const result = await call("GET", "/v1/permissions");
        return result.ok ? { ok: true, value: parsePermissions(result.value) } : result;
      },
      setDefault: async (defaultLevel: PermissionLevel): Promise<ControlResult<PermissionsView>> => {
        const result = await call("PUT", "/v1/permissions", { json: { defaultLevel } });
        return result.ok ? { ok: true, value: parsePermissions(result.value) } : result;
      },
      /** `level: null` puts the Bot back on the default. */
      setBot: async (bot: string, level: PermissionLevel | null): Promise<ControlResult<PermissionsView>> => {
        const result = await call("PUT", "/v1/permissions", { json: { bot, level } });
        return result.ok ? { ok: true, value: parsePermissions(result.value) } : result;
      },
    },
  };
}
