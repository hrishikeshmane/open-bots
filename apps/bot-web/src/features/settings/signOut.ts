/**
 * Signing devices out, said only from answers. The Devices list on screen is two live streams (the
 * server's sessions, the launcher's phones and browsers) that arrive apart: until the server's came, a
 * browser's row has no session to end, and Sign out others said "Every other device is signed out."
 * with that browser still in. So nothing here reads that list. Each sign-out asks the server who is
 * signed in, ends what it names, and asks again: "signed out" is what the last answer showed.
 */
import type { AccessClientView, SignedInNow } from "@open-bots/t3-adapter";

export type Answer<A = unknown> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string };

/** The server's part: who is signed in now (a fresh answer), and ending one session or one unused link. */
export interface SignedInServer {
  readonly read: () => Promise<Answer<SignedInNow>>;
  readonly endSession: (sessionId: string) => Promise<Answer>;
  readonly endLink: (linkId: string) => Promise<Answer>;
}

export type SignOutOutcome =
  | { readonly kind: "done" }
  /** The last answer still showed these (`links`: only unused pairing links are left). */
  | { readonly kind: "left"; readonly clients: ReadonlyArray<AccessClientView>; readonly links: number }
  /** The server didn't say who is signed in. */
  | { readonly kind: "unknown"; readonly error: string };

/** Answers asked for at most: what the last one still shows is left, for the person to press again. */
const MOST_READS = 4;

/** Which sessions, or unused pairing links, a sign-out ends. */
type Target = (one: { readonly sessionId?: string; readonly launcherDeviceId: string | null; readonly launcherBrowserId: string | null }) => boolean;

/**
 * Ends every session and unused pairing link `isTarget` names, then asks again, until an answer shows
 * none. Never this browser. What ending one answered is not read: only the next answer counts.
 */
async function endUntilGone(server: SignedInServer, isTarget: Target): Promise<SignOutOutcome> {
  for (let read = 1; ; read += 1) {
    const now = await server.read();
    if (!now.ok) return { kind: "unknown", error: now.error };
    const clients = now.value.clients.filter((client) => !client.current && isTarget(client));
    const links = now.value.openLinks.filter(isTarget).map((link) => link.id);
    if (clients.length === 0 && links.length === 0) return { kind: "done" };
    if (read === MOST_READS) return { kind: "left", clients, links: links.length };
    // Links first: one of them used meanwhile is a session the next answer shows.
    await Promise.all(links.map((id) => server.endLink(id)));
    await Promise.all(clients.map((client) => server.endSession(client.sessionId)));
  }
}

/** Every device but this one, and every unused pairing link. */
export const signOutEveryOther = (server: SignedInServer): Promise<SignOutOutcome> => endUntilGone(server, () => true);

/** One row's device: the sessions its row had, and any other session or unused link of the same phone or paired browser. */
export function signOutOne(server: SignedInServer, target: { readonly sessionIds: ReadonlyArray<string>; readonly deviceId: string | null; readonly browserId: string | null }): Promise<SignOutOutcome> {
  return endUntilGone(
    server,
    (one) =>
      (one.sessionId !== undefined && target.sessionIds.includes(one.sessionId)) ||
      (target.deviceId !== null && one.launcherDeviceId === target.deviceId) ||
      (target.browserId !== null && one.launcherBrowserId === target.browserId),
  );
}

const MOST_NAMED = 3;
/** "Chrome on Linux", "Safari on iOS and 2 × Chrome on Linux", at most three names. */
function namesOf(clients: ReadonlyArray<AccessClientView>, nameOf: (client: AccessClientView) => string): string {
  const counts = new Map<string, number>();
  for (const client of clients) counts.set(nameOf(client), (counts.get(nameOf(client)) ?? 0) + 1);
  const all = [...counts].map(([name, count]) => (count === 1 ? name : `${count} × ${name}`));
  const shown = all.length > MOST_NAMED ? [...all.slice(0, MOST_NAMED - 1), `${all.length - MOST_NAMED + 1} more`] : all;
  return shown.length === 1 ? shown[0]! : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)!}`;
}

/** One sentence from an error that may or may not end in a period. */
const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/**
 * Sign out others' line. `keysError`: the launcher didn't end the other browsers' or the phones' own
 * keys, so they can still reach it, whatever the server says.
 */
export function othersLine(outcome: SignOutOutcome, keysError: string | null, nameOf: (client: AccessClientView) => string = (client) => client.name): string {
  const again = "Press Sign out others again.";
  if (outcome.kind === "left") return outcome.clients.length > 0 ? `Still signed in: ${namesOf(outcome.clients, nameOf)}. ${again}` : `A connection link nobody has used yet still works. ${again}`;
  if (outcome.kind === "unknown") return `Your other devices may still be signed in: ${sentence(outcome.error)} ${again}`;
  if (keysError !== null) return `Your other devices may still reach this computer: ${sentence(keysError)} ${again}`;
  return "Every other device is signed out.";
}

/** One row's Sign out, the same way. */
export function oneLine(name: string, outcome: SignOutOutcome, keyError: string | null): string {
  if (outcome.kind === "left") return outcome.clients.length === 0 ? `${name} is signed out, but a connection link made for it still works. Press Sign out again.` : `${name} is still signed in. Press Sign out again.`;
  if (outcome.kind === "unknown") return `${name} may still be signed in: ${sentence(outcome.error)} Press Sign out again.`;
  if (keyError !== null) return `${name} may still reach this computer: ${sentence(keyError)} Press Sign out again.`;
  return `${name} is signed out.`;
}
