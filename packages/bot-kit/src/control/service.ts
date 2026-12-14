/** The always-on service (`/v1/service`): whether OpenBots starts by itself after a restart. */
import { text } from "./shape.ts";
import type { ControlResult, Transport } from "./transport.ts";

/** A line the always-on switch shows under it: what is still left, and the command that does it. */
export interface ServiceNote {
  readonly id: string;
  readonly text: string;
  readonly command: string | null;
}

/** Whether OpenBots keeps running after a restart: the always-on service, read from the computer's service manager. */
export interface ServiceStatus {
  /**
   * It starts by itself after a restart. A launcher from before the switch has no `on`: its
   * `installed` stands for it, and `switchable` is false (the command is all it offers).
   */
  readonly on: boolean;
  /** The switch can change it here (a launcher with the write, a service manager, not a dev stack). */
  readonly switchable: boolean;
  /** This computer has a service manager OpenBots can use. */
  readonly available: boolean;
  /** Why it can't be turned on here although there is one (the desktop app run from a disk image), or null. */
  readonly reason: string | null;
  /** A dev stack: it never keeps itself running. */
  readonly dev: boolean;
  readonly installed: boolean;
  readonly kind: "systemd-user" | "launchd" | "cron" | null;
  readonly installedAt: string | null;
  readonly notes: readonly ServiceNote[];
  /** The last change didn't happen: what failed, and the command that does it by hand. */
  readonly failure: { readonly message: string; readonly command: string | null } | null;
  /** The command that turns it on in a terminal. */
  readonly command: string;
}

export function normalizeServiceStatus(raw: unknown): ServiceStatus {
  const value = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const kind = value.kind === "systemd-user" || value.kind === "launchd" || value.kind === "cron" ? value.kind : null;
  const installed = value.installed === true && kind !== null;
  const modern = typeof value.on === "boolean";
  const dev = value.dev === true;
  const available = modern ? value.available === true : true;
  const text = (item: unknown): string | null => (typeof item === "string" && item !== "" ? item : null);
  const notes = Array.isArray(value.notes)
    ? value.notes.flatMap((item): ServiceNote[] => {
        const note = item !== null && typeof item === "object" ? (item as Record<string, unknown>) : {};
        const line = text(note.text);
        return line === null ? [] : [{ id: text(note.id) ?? "note", text: line, command: text(note.command) }];
      })
    : [];
  const failure = value.failure !== null && typeof value.failure === "object" ? (value.failure as Record<string, unknown>) : null;
  const failed = failure === null ? null : text(failure.message);
  return {
    on: modern ? value.on === true : installed,
    switchable: modern && available && !dev,
    available,
    reason: modern && !available ? text(value.reason) : null,
    dev,
    installed,
    kind,
    installedAt: typeof value.installedAt === "string" ? value.installedAt : null,
    notes,
    failure: failed === null ? null : { message: failed, command: text(failure?.command) },
    command: text(value.command) ?? "openbots service install",
  };
}

/** The control client's calls for this area (`makeControlClient` composes them). */
export function serviceCalls({ call, mapped }: Transport) {
  return {
    /** The always-on service (`/v1/service`, admin): whether OpenBots starts by itself after a restart. A launcher from before answers 404. */
    service: {
      get: (): Promise<ControlResult<ServiceStatus>> => mapped(call<unknown>("GET", "/v1/service"), normalizeServiceStatus),
      /** Settings' switch: on or off for restarts; nothing running is stopped. Answers what is true afterwards (and `failure`). */
      set: (on: boolean): Promise<ControlResult<ServiceStatus>> => mapped(call<unknown>("PUT", "/v1/service", { json: { on } }), normalizeServiceStatus),
    },
  };
}
