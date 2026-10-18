/**
 * Timestamps to ISO strings (pure: effect's DateTime only), shared by the shell and chat
 * mappers. Kept apart from shell.ts so the chat mapper (and the fixtures that bot-kit tests
 * import) never pull in the runtime's browser-facing modules.
 */
import * as DateTime from "effect/DateTime";

/** ISO string for any timestamp T3 hands us (DateTime.Utc, ISO string, Date), else null. */
export function isoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (DateTime.isDateTime(value)) return DateTime.formatIso(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === "object" && "epochMilliseconds" in value) {
    const ms = (value as { epochMilliseconds: unknown }).epochMilliseconds;
    return typeof ms === "number" ? new Date(ms).toISOString() : null;
  }
  return null;
}
