/**
 * Who a group chat message names (grok-visual-gap §10): `@MentionName` or `@slug` in any case, or
 * the display name as written, whole words only; the text comes back whole, in order.
 */
import { describe, expect, it } from "vite-plus/test";

import { mentionMatcher, type MentionPiece, type PeerMention } from "./peerMentions";

const account: PeerMention = { slug: "account-manager", name: "Account Manager", mentionName: "AccountManager" };
const accountant: PeerMention = { slug: "acct", name: "Account", mentionName: "Acct" };
const split = (text: string, mentions: ReadonlyArray<PeerMention> = [account, accountant]) => mentionMatcher(mentions)!.split(text);
const named = (pieces: ReadonlyArray<MentionPiece>) => pieces.flatMap((piece) => (typeof piece === "string" ? [] : [`${piece.text}=${piece.mention.slug}`]));
const joined = (pieces: ReadonlyArray<MentionPiece>) => pieces.map((piece) => (typeof piece === "string" ? piece : piece.text)).join("");

describe("mentionMatcher", () => {
  it("finds @mentions in any case, by mention name or slug", () => {
    expect(named(split("@accountmanager and @ACCT, then @account-manager."))).toEqual(["@accountmanager=account-manager", "@ACCT=acct", "@account-manager=account-manager"]);
  });

  it("finds a display name as written, the longest first", () => {
    expect(named(split("Account Manager owns it; Account checks."))).toEqual(["Account Manager=account-manager", "Account=acct"]);
  });

  it("leaves words that only contain a name, other cases of a name, and addresses alone", () => {
    expect(named(split("Accounts, account manager, me@AccountManager.com"))).toEqual([]);
  });

  it("gives back every character in order", () => {
    const text = "Ask @AccountManager: is Account Manager free?";
    expect(joined(split(text))).toBe(text);
  });

  it("has nothing to match with no members", () => {
    expect(mentionMatcher([])).toBeNull();
  });
});
