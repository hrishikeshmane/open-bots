/** The server's live list of sign-ins and pairing codes, plain: what the launcher's sign-in watch reads. */
import type { AuthAccessStreamEvent, AuthClientSession, AuthPairingLink } from "@t3tools/contracts/auth";

export interface SignInRecord {
  readonly kind: "session" | "code";
  readonly id: string;
  /** Set by the server: which way it signed in, or what the code is for. */
  readonly subject: string;
  /** What the client, or whoever made the code, named itself. */
  readonly label: string | null;
  readonly scopes: ReadonlyArray<string>;
  /** When it was made (epoch ms). */
  readonly at: number;
}

export type SignInEvent = { readonly type: "seen"; readonly records: ReadonlyArray<SignInRecord> } | { readonly type: "gone"; readonly id: string };

// `scopes` keeps to the names older clients know; `permissions` is what it holds.
const held = (grant: { readonly scopes: ReadonlyArray<string>; readonly permissions?: ReadonlyArray<string> | undefined }) => grant.permissions ?? grant.scopes;
const session = (one: AuthClientSession): SignInRecord => ({ kind: "session", id: one.sessionId, subject: one.subject, label: one.client.label ?? null, scopes: held(one), at: one.issuedAt.epochMilliseconds });
const code = (one: AuthPairingLink): SignInRecord => ({ kind: "code", id: one.id, subject: one.subject, label: one.label ?? null, scopes: held(one), at: one.createdAt.epochMilliseconds });

/** Null for an event of a kind this doesn't know. */
export function toSignInEvent(event: AuthAccessStreamEvent): SignInEvent | null {
  switch (event.type) {
    case "snapshot":
      return { type: "seen", records: [...event.payload.pairingLinks.map(code), ...event.payload.clientSessions.map(session)] };
    case "clientUpserted":
      return { type: "seen", records: [session(event.payload)] };
    case "pairingLinkUpserted":
      return { type: "seen", records: [code(event.payload)] };
    case "clientRemoved":
      return { type: "gone", id: event.payload.sessionId };
    case "pairingLinkRemoved":
      return { type: "gone", id: event.payload.id };
    default:
      return null;
  }
}
