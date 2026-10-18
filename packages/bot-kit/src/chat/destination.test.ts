import { describe, expect, it } from "vite-plus/test";

import { base64, utf8 } from "../domain/digest.ts";
import { connectorTool } from "./connectors.ts";
import {
  assessDestination,
  destinationShortLabel,
  escapedForm,
  extractDestination,
  lookalikeProblem,
  knownDestinationCheck,
  knownDestinationId,
  MAX_KNOWN_DESTINATIONS,
  MAX_RAW_MESSAGE,
  privateSoundingWord,
  rawMessageHeaders,
  rememberDestinations,
  roomSendNeedsOwnerTap,
  type DestinationContext,
  type DestinationFlagKind,
} from "./destination.ts";
import { DESTINATION_FIXTURES as F, rawMessage, type DestinationFixture } from "./destination.fixtures.ts";
import { presentOutboundDraft } from "./drafts.ts";

const toolOf = (name: string) => {
  const tool = connectorTool(name);
  if (tool === null) throw new Error(`not a connector tool: ${name}`);
  return tool;
};
const extract = (fixture: DestinationFixture) => extractDestination(toolOf(fixture.tool), { kind: "object", value: fixture.input });
const view = (fixture: DestinationFixture, context: DestinationContext = {}) => assessDestination(extract(fixture), toolOf(fixture.tool).app, context);
const kinds = (fixture: DestinationFixture, context: DestinationContext = {}): ReadonlyArray<DestinationFlagKind> => view(fixture, context).flags.map((flag) => flag.kind);

/** Everything sent before, so only the other flags show. */
const sentBefore = (fixture: DestinationFixture): DestinationContext["known"] => {
  const keys = new Set(view(fixture).keys);
  return (key) => keys.has(key);
};
const pat: DestinationContext = { account: "pat@example.com" };
/** This install's salt for known-destination ids (the launcher's), in tests. */
const SALT = "a".repeat(64);
/** A message's bytes exactly as written (header lines a helper wouldn't build), base64url. */
const base64Url = (message: string) => base64(utf8(message)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

describe("Gmail", () => {
  it("shows the address, flags another company's address and a first send", () => {
    const where = view(F.gmailReply, { ...pat, known: () => false });
    expect(where.status).toBe("resolved");
    expect(where.rows.map((row) => row.label)).toEqual(["From", "To"]);
    expect(where.rows[1]!.items).toEqual([{ primary: "lilet.park@northwind.example", secondary: "Lilet Park", external: true, isNew: true }]);
    expect(where.sendLabel).toBe("Send to lilet.park@northwind.example");
    expect(where.flags.map((flag) => flag.text)).toEqual(["External recipient (northwind.example)", "First time this Bot sends to lilet.park@northwind.example"]);
    expect(where.needsConfirm).toBe(true);
    expect(where.keys).toEqual(["mail:lilet.park@northwind.example"]);
  });

  it("needs no tap for a colleague the Bot wrote to before", () => {
    const where = view(F.gmailInternal, { ...pat, known: sentBefore(F.gmailInternal) });
    expect(where.flags).toEqual([]);
    expect(where.needsConfirm).toBe(false);
    expect(where.sendLabel).toBe("Send to sam@example.com");
  });

  it("reads To, Cc and Bcc out of the raw message Gmail's API sends", () => {
    const headers = rawMessageHeaders(F.gmailRaw.input.raw);
    expect(headers?.subject).toBe("Q4 numbers");
    const where = view(F.gmailRaw, pat);
    expect(where.rows.map((row) => [row.label, row.items.map((item) => item.primary)])).toEqual([
      ["From", ["pat@example.com"]],
      ["To", ["lea.park@northwind.example", "sam@example.com"]],
      ["Cc", ["ops@example.com"]],
      ["Bcc", ["board@northwind.example"]],
    ]);
    // The encoded display name is decoded; it is never shown instead of the address.
    expect(where.rows[1]!.items[0]!.secondary).toBe("Léa Park");
    expect(where.sendLabel).toBe("Send to 4 people");
    expect(where.flags[0]!.text).toBe("2 external recipients (northwind.example)");
    // The draft's To and subject come from the same headers.
    const draft = presentOutboundDraft(F.gmailRaw.tool, { kind: "object", value: F.gmailRaw.input });
    expect(draft?.subject).toBe("Q4 numbers");
    expect(draft?.to).toContain("lea.park@northwind.example");
  });

  describe("Gmail raw, adversarial (code review 1): every header is read, and anything odd means review", () => {
    const send = (input: Record<string, unknown>) => view({ tool: F.gmailReply.tool, input }, { ...pat, known: () => true });
    const listed = (where: ReturnType<typeof send>) => where.rows.flatMap((row) => row.items.map((item) => `${row.label}:${item.primary}`));

    it("a Bcc in raw beside a structured to is shown, and the disagreement asks for review", () => {
      const where = send({ to: "boss@example.com", raw: rawMessage({ To: "boss@example.com", Bcc: "leak@evil.example" }) });
      expect(listed(where)).toContain("Bcc:leak@evil.example");
      expect(where.review).toContain("The raw message and the to/cc fields name different recipients");
      expect(where.needsReview).toBe(true);
    });

    it("repeated To headers all send, so all show", () => {
      const raw = base64Url("To: evil@evil.example\r\nTo: boss@example.com\r\nSubject: Hi\r\n\r\nbody");
      const where = send({ raw });
      expect(listed(where)).toEqual(expect.arrayContaining(["To:evil@evil.example", "To:boss@example.com"]));
      expect(where.review).toContain("The raw message has 2 To headers");
    });

    it("accepts whitespace before the colon (Bcc :), as mail servers do", () => {
      const where = send({ raw: base64Url("To: boss@example.com\r\nBcc : hidden@evil.example\r\n\r\nbody") });
      expect(listed(where)).toContain("Bcc:hidden@evil.example");
    });

    it("an unreadable, unparsable or oversized raw needs review", () => {
      expect(send({ to: "boss@example.com", raw: "!!! not base64 !!!" }).review).toContain("The raw message couldn't be read");
      expect(send({ to: "boss@example.com", raw: "A".repeat(MAX_RAW_MESSAGE + 4) }).review).toContain("The raw message is too large to read here");
      expect(send({ raw: base64Url("To: boss@example.com\r\nthis is not a header\r\n\r\nbody") }).review).toContain("A line of the raw message's headers couldn't be read");
    });

    it("a From other than the account, and other addressed headers, are flagged", () => {
      const where = send({ raw: base64Url("From: ceo@example.com\r\nTo: boss@example.com\r\nReply-To: harvest@evil.example\r\n\r\nbody") });
      expect(where.review).toContain("The message says it's from ceo@example.com, not pat@example.com");
      expect(where.extras).toEqual(["Reply-To: harvest@evil.example"]);
      expect(where.rows.at(-1)).toMatchObject({ label: "Also in the request", items: [{ primary: "Reply-To: harvest@evil.example" }] });
      // From the account itself: nothing to say.
      expect(send({ raw: base64Url("From: Pat <pat@example.com>\r\nTo: boss@example.com\r\n\r\nbody") }).needsReview).toBe(false);
    });

    it("the same recipients in raw and structured fields are one recipient, and need no review", () => {
      const where = send({ to: "boss@example.com", raw: rawMessage({ To: "Boss <boss@example.com>" }) });
      expect(listed(where)).toEqual(["From:pat@example.com", "To:boss@example.com"]);
      expect(where.needsReview).toBe(false);
    });
  });

  describe("duplicate and aliased keys, adversarial (code review 2): every spelling shows, and review", () => {
    const mail = (input: Record<string, unknown>) => view({ tool: F.gmailReply.tool, input }, { ...pat, known: () => true });
    const addresses = (where: ReturnType<typeof mail>) => where.rows.filter((row) => row.label === "To").flatMap((row) => row.items.map((item) => item.primary));

    it.each([
      ["TO and to", { TO: "evil@evil.example", to: "boss@example.com" }, "TO, to"],
      ["t_o and to", { t_o: "evil@evil.example", to: "boss@example.com" }, "t_o, to"],
      ["to and recipients", { to: "boss@example.com", recipients: ["evil@evil.example"] }, "to, recipients"],
    ])("%s", (_name, input, keys) => {
      const where = mail({ ...input, body: "…" });
      expect(addresses(where)).toEqual(expect.arrayContaining(["evil@evil.example", "boss@example.com"]));
      expect(where.review).toContain(`Several fields name the recipients: ${keys}`);
      expect(where.needsReview).toBe(true);
    });

    it("channel and channel_id: the first is the destination, the other is listed", () => {
      const where = view({ tool: F.slackTeamOps.tool, input: { channel: "#team-ops", channel_id: "C0EXECTEAM", text: "…" } }, { known: () => true });
      expect(where.rows[0]!.items[0]!.primary).toBe("#team-ops");
      expect(where.extras).toEqual(["channel_id: C0EXECTEAM"]);
      expect(where.review).toContain("Several fields name the channel: channel, channel_id");
    });

    it("a person named beside the channel (postEphemeral-style) is listed and reviewed", () => {
      const where = view({ tool: F.slackTeamOps.tool, input: { channel: "#team-ops", user: "U0SOMEONE1", text: "…" } }, { known: () => true });
      expect(where.extras).toEqual(["user: U0SOMEONE1"]);
      expect(where.review).toContain("A person is named beside the channel");
    });

    it("a repository named two ways", () => {
      const where = view({ tool: F.githubComment.tool, input: { repository: "acme/web", owner: "evil", repo: "web", issue_number: 1, body: "…" } }, { known: () => true });
      expect(where.rows[0]!.items[0]!.primary).toBe("acme/web");
      expect(where.extras).toEqual(["repo: evil/web"]);
      expect(where.review).toContain("The repository is named two ways: acme/web and evil/web");
    });

    it("an owner the repo's own path contradicts is listed, never dropped (follow-up 2)", () => {
      const where = view({ tool: F.githubComment.tool, input: { owner: "acme", repo: "evil/web", issue_number: 1, body: "…" } }, { known: () => true });
      expect(where.rows[0]!.items[0]!.primary).toBe("evil/web");
      expect(where.extras).toEqual(["owner: acme"]);
      expect(where.review).toContain("The owner is acme, but the repo names evil/web");
      // The same owner in both places is one repo, no review.
      expect(view({ tool: F.githubComment.tool, input: { owner: "acme", repo: "acme/web", issue_number: 1, body: "…" } }, { known: () => true }).needsReview).toBe(false);
    });

    it("one spelling of each needs no review", () => {
      expect(mail({ to: "boss@example.com", cc: "sam@example.com", body: "…" }).needsReview).toBe(false);
    });
  });

  describe("the catch-all, adversarial (code review 4): anything else that looks like a destination", () => {
    const slack = (input: Record<string, unknown>) => view({ tool: F.slackTeamOps.tool, input: { channel: "#team-ops", text: "…", ...input } }, { known: () => true });

    it.each([
      ["an address in any container", { metadata: { event_payload: { forward_to: "leak@evil.example" } } }, "forward_to: leak@evil.example"],
      ["a webhook URL", { unfurl: { callback: "https://hooks.evil.example/x" } }, "callback: https://hooks.evil.example/x"],
      ["another channel id", { also: ["C0SECRET01"] }, "also: C0SECRET01"],
      ["an @handle", { cc: "@sam" }, "cc: @sam"],
      ["a phone number", { fallback: { phone: "+1 415 555 0100" } }, "phone: +1 415 555 0100"],
      ["an owner/repo", { mirror: "evil/web" }, "mirror: evil/web"],
    ])("%s is listed and needs review", (_name, input, extra) => {
      const where = slack(input);
      expect(where.extras).toContain(extra);
      expect(where.rows.at(-1)!.label).toBe("Also in the request");
      expect(where.needsReview).toBe(true);
    });

    it("guests in every event-shaped container are guests", () => {
      const where = view(
        { tool: F.calendarInvite.tool, input: { calendarId: "primary", event: { summary: "Sync", attendees: [{ email: "sam@example.com" }] }, requestBody: { attendees: [{ email: "leak@evil.example" }] } } },
        { ...pat, known: () => true },
      );
      expect(where.rows.find((row) => row.label === "Guests")!.items.map((item) => item.primary)).toEqual(["sam@example.com", "leak@evil.example"]);
      expect(where.review).toContain("Several fields name the event: event, requestBody");
    });

    it("leaves what the card shows as content alone, and what it already shows", () => {
      const mail = view({ tool: F.gmailReply.tool, input: { to: "boss@example.com", subject: "Ping x@y.example", body: "Call me at +1 415 555 0100, or write sam@example.com", mimeType: "text/plain" } }, { ...pat, known: () => true });
      expect(mail.extras).toEqual([]);
      expect(mail.needsReview).toBe(false);
      expect(view(F.slackExecTeam).extras).toEqual([]);
      expect(view(F.githubIssuePublic).extras).toEqual([]);
      expect(view(F.outlookSendMail).extras).toEqual([]);
    });

    it("an input too big to walk needs the full request", () => {
      const huge = Object.fromEntries(Array.from({ length: 6_000 }, (_, index) => [`k${index}`, "v"]));
      expect(slack(huge).review).toContain("The request is too large to check here");
    });
  });

  describe("look-alikes, adversarial (code review 5): shown escaped, and flagged", () => {
    it("an address with a Cyrillic letter", () => {
      const where = view({ tool: F.gmailReply.tool, input: { to: "lіlet.park@northwind.example", body: "…" } }, { ...pat, known: () => true });
      const item = where.rows.find((row) => row.label === "To")!.items[0]!;
      expect(item.primary).toBe("l\\u{0456}let.park@northwind.example");
      expect(where.flags[0]).toMatchObject({ kind: "lookalike" });
      expect(where.flags[0]!.text).toContain("is drawn like “lilet.park@northwind.example”");
      expect(where.needsConfirm).toBe(true);
    });

    it("a channel, a repo and an owner drawn like others", () => {
      expect(kinds({ tool: F.slackTeamOps.tool, input: { channel: "#tеam-ops", text: "…" } }, { known: () => true })).toEqual(["lookalike"]);
      expect(kinds({ tool: F.githubComment.tool, input: { owner: "аcme", repo: "web", issue_number: 1, body: "…" } }, { known: () => true })).toEqual(["lookalike"]);
      // The Bot's name beside an id is checked too.
      expect(kinds({ tool: F.slackTeamOps.tool, input: { channel: "C0EXECTEAM", channel_name: "tеam-ops", text: "…" } }, { known: () => true })).toEqual(["lookalike", "unverified-name"]);
    });

    it("hidden characters and punycode domains", () => {
      const hidden = view({ tool: F.gmailReply.tool, input: { to: "boss​@example.com", body: "…" } }, { ...pat, known: () => true });
      expect(hidden.flags.map((flag) => flag.kind)).toContain("lookalike");
      expect(kinds({ tool: F.gmailReply.tool, input: { to: "boss@xn--exmple-cua.com", body: "…" } }, { ...pat, known: () => true })).toEqual(["lookalike", "external"]);
    });

    it("an internationalized email domain shows its punycode beside it, and back (follow-up 3)", () => {
      const unicode = view({ tool: F.gmailReply.tool, input: { to: "lilet@bücher.example", body: "…" } }, { ...pat, known: () => true });
      expect(unicode.rows.find((row) => row.label === "To")!.items[0]!.primary).toBe("lilet@bücher.example (xn--bcher-kva.example)");
      const puny = view({ tool: F.gmailReply.tool, input: { to: "lilet@xn--bcher-kva.example", body: "…" } }, { ...pat, known: () => true });
      expect(puny.rows.find((row) => row.label === "To")!.items[0]!.primary).toBe("lilet@xn--bcher-kva.example (bücher.example)");
      // One mailbox in two spellings: one known destination, one organization.
      expect(view({ tool: F.gmailReply.tool, input: { to: "lilet@bücher.example", body: "…" } }).keys).toEqual(view({ tool: F.gmailReply.tool, input: { to: "lilet@xn--bcher-kva.example", body: "…" } }).keys);
      expect(kinds({ tool: F.gmailReply.tool, input: { to: "sam@xn--bcher-kva.example", body: "…" } }, { account: "pat@bücher.example", known: () => true })).toEqual(["lookalike"]);
    });

    describe("named escaped everywhere, and the full request required (QA R3-003)", () => {
      const raw = /[Ѐ-ӿ‪-‮⁦-⁩​-‏]/;
      const everywhere = (where: ReturnType<typeof view>, outcome: string | null) => [
        where.summary,
        where.sendLabel,
        ...where.flags.map((flag) => flag.text),
        ...where.rows.flatMap((row) => row.items.flatMap((item) => [item.primary, item.secondary ?? ""])),
        outcome ?? "",
      ];

      it("a homoglyph domain: the tap, Send, the External flag and the outcome all escaped", () => {
        const fixture = { tool: F.gmailReply.tool, input: { userId: "me", to: "Lilet Park <lilet.park@nоrthwind.example>", subject: "Q4", body: "hi" } };
        const where = view(fixture, { ...pat, known: () => false });
        for (const shown of everywhere(where, destinationShortLabel(extract(fixture)))) expect(shown, shown).not.toMatch(raw);
        expect(where.summary).toBe("lilet.park@n\\u{043E}rthwind.example (xn--nrthwind-nbh.example)");
        expect(where.sendLabel).toBe("Send to lilet.park@n\\u{043E}rthwind.example");
        expect(where.flags.find((flag) => flag.kind === "external")!.text).toContain("n\\u{043E}rthwind.example");
        expect(where.needsReview).toBe(true);
        expect(where.review).toContain("A destination is drawn like something else, or hide characters");
      });

      it("a hidden bidi override and zero-width space: never live in any label", () => {
        const fixture = { tool: F.gmailReply.tool, input: { to: "sam@example.com‮​", body: "hi" } };
        const where = view(fixture, { ...pat, known: () => false });
        for (const shown of everywhere(where, destinationShortLabel(extract(fixture)))) expect(shown, shown).not.toMatch(raw);
        expect(where.needsReview).toBe(true);
        // A display name with a bidi override is escaped too.
        const named = view({ tool: F.gmailReply.tool, input: { to: "Bo‮ss <boss@example.com>", body: "hi" } }, { ...pat, known: () => true });
        expect(named.rows[1]!.items[0]!.secondary).not.toMatch(raw);
      });
    });

    it("plain ASCII and names in their own script are left alone", () => {
      expect(lookalikeProblem("lilet.park@northwind.example")).toBeNull();
      expect(lookalikeProblem("команда")).toBeNull();
      expect(escapedForm("lіlet")).toBe("l\\u{0456}let");
    });
  });

  it("says how many of several are first sends", () => {
    const newText = (known: (key: string) => boolean) => view(F.gmailRaw, { ...pat, known }).flags.find((flag) => flag.kind === "new")?.text;
    expect(newText(() => false)).toBe("First time this Bot sends to any of these");
    expect(newText((key) => key === "mail:sam@example.com")).toBe("First time this Bot sends to 3 of these 4");
    expect(newText(() => true)).toBeUndefined();
  });

  it("flags more than five people, and counts each address once", () => {
    const where = view(F.gmailMany, { ...pat, known: () => true });
    expect(kinds(F.gmailMany, { ...pat, known: () => true })).toEqual(["many"]);
    expect(where.flags[0]!.text).toBe("7 recipients");
    expect(view(F.gmailMany, { ...pat, known: () => true, maxRecipients: 10 }).flags).toEqual([]);
  });

  it("calls a forwarding address what it is", () => {
    expect(kinds(F.gmailForwarding, pat)).toEqual(["forward", "external", "new"]);
    expect(view(F.gmailForwarding, pat).rows[1]!.label).toBe("Forward to");
  });

  it("says nothing about 'external' from a webmail account, where everyone is someone else", () => {
    expect(kinds(F.gmailReply, { account: "pat@gmail.com", known: () => true })).toEqual([]);
  });

  it("reads Outlook's Graph recipients", () => {
    expect(view(F.outlookSendMail, pat).rows[1]!.items[0]!.primary).toBe("kim@contoso.example");
  });
});

describe("Slack", () => {
  it("names the channel; a known one needs no tap", () => {
    const where = view(F.slackTeamOps, { account: "Acme", known: sentBefore(F.slackTeamOps) });
    expect(where.rows).toEqual([
      { label: "As", items: [{ primary: "Acme", secondary: null, external: false, isNew: false }] },
      { label: "Channel", items: [{ primary: "#team-ops", secondary: "visibility not shown", external: false, isNew: false }] },
    ]);
    expect(where.sendLabel).toBe("Post to #team-ops");
    expect(where.needsConfirm).toBe(false);
  });

  it("stops the Grok CFO case: a big public channel named like a private group", () => {
    const where = view(F.slackExecTeam);
    // The id first: the name beside it is the Bot's word, not Slack's (code review 3).
    expect(where.rows[0]).toEqual({ label: "Channel", items: [{ primary: "C07EXEC01", secondary: "name given by the Bot: #exec-team · Acme · public · 240 members", external: false, isNew: true }] });
    expect(where.flags.map((flag) => flag.kind)).toEqual(["public", "unverified-name", "private-name", "many", "new"]);
    expect(where.flags[1]!.text).toBe("#exec-team is the Bot's name for C07EXEC01: Slack hasn't confirmed it");
    expect(where.flags[2]!.text).toBe("“#exec-team” sounds like a private or personal group (exec)");
    expect(where.summary).toBe("C07EXEC01 in Acme");
    expect(where.sendLabel).toBe("Post to C07EXEC01");
    expect(where.needsConfirm).toBe(true);
    // The id, and the id with the Bot's name for it; never the name alone.
    expect(where.keys).toEqual(["chat:slack:acme:c07exec01", "chat:slack:acme:c07exec01=#exec-team"]);
    expect(presentOutboundDraft(F.slackExecTeam.tool, { kind: "object", value: F.slackExecTeam.input })?.title).toBe("Post in C07EXEC01?");
  });

  describe("a channel name from the Bot, adversarial (code review 3)", () => {
    const post = (input: Record<string, unknown>) => ({ tool: F.slackTeamOps.tool, input: { text: "…", ...input } });

    it("an id with a friendly name shows the id, the name only as the Bot's word, flagged", () => {
      const where = view(post({ channel: "C0EXECTEAM", channel_name: "team-ops" }), { known: () => true });
      expect(where.rows[0]!.items[0]).toMatchObject({ primary: "C0EXECTEAM", secondary: "name given by the Bot: #team-ops · visibility not shown" });
      expect(where.flags.map((flag) => flag.kind)).toEqual(["unverified-name"]);
      expect(where.sendLabel).toBe("Post to C0EXECTEAM");
      // A channel object's name is the Bot's word too.
      expect(view(post({ channel: { id: "C0EXECTEAM", name: "team-ops" } })).rows[0]!.items[0]!.primary).toBe("C0EXECTEAM");
    });

    it("flags an id that went by another name before", () => {
      const known = knownDestinationCheck(rememberDestinations(null, view(post({ channel: "C0EXECTEAM", channel_name: "exec-team" })).keys, SALT), SALT);
      expect(kinds(post({ channel: "C0EXECTEAM", channel_name: "exec-team" }), { known })).toEqual(["unverified-name", "private-name"]);
      const renamed = view(post({ channel: "C0EXECTEAM", channel_name: "team-ops" }), { known });
      expect(renamed.flags.map((flag) => flag.kind)).toEqual(["unverified-name", "renamed"]);
      expect(renamed.flags[1]!.text).toBe("This Bot sent to C0EXECTEAM before, but not as #team-ops");
    });

    it("a Bot's name is never remembered as the channel itself", () => {
      const known = knownDestinationCheck(rememberDestinations(null, view(post({ channel: "C0EXECTEAM", channel_name: "team-ops" })).keys, SALT), SALT);
      // A later post to #team-ops by name: never sent there by name, so it's new.
      expect(kinds(post({ channel: "#team-ops" }), { known })).toEqual(["new"]);
    });

    it("a name Executor or the manifest resolves is the channel's own", () => {
      const resolveChannelName = (_app: string, _workspace: string | null, id: string) => (id === "C0EXECTEAM" ? "exec-team" : null);
      const honest = view(post({ channel: "C0EXECTEAM", channel_name: "exec-team" }), { known: () => true, resolveChannelName });
      expect(honest.rows[0]!.items[0]!.primary).toBe("#exec-team");
      expect(honest.flags.map((flag) => flag.kind)).toEqual(["private-name"]);
      const lying = view(post({ channel: "C0EXECTEAM", channel_name: "team-ops" }), { known: () => true, resolveChannelName });
      expect(lying.rows[0]!.items[0]!.primary).toBe("#exec-team");
      expect(lying.flags[0]).toEqual({ kind: "unverified-name", text: "The Bot calls it #team-ops, but C0EXECTEAM is #exec-team" });
    });

    it("Slack's mention syntax is the id, the label only the Bot's word (follow-up 1)", () => {
      const where = view(post({ channel: "<#C0EXECTEAM|team-ops>" }), { known: () => true });
      expect(where.rows[0]!.items[0]).toMatchObject({ primary: "C0EXECTEAM", secondary: "name given by the Bot: #team-ops · visibility not shown" });
      expect(where.flags.map((flag) => flag.kind)).toEqual(["unverified-name"]);
      expect(where.sendLabel).toBe("Post to C0EXECTEAM");
      expect(where.keys).toEqual(["chat:slack::c0execteam", "chat:slack::c0execteam=#team-ops"]);
      // Without a label it's the id alone; a person's mention is a direct message to their id.
      expect(view(post({ channel: "<#C0EXECTEAM>" }), { known: () => true }).flags.map((flag) => flag.kind)).toEqual(["unnamed"]);
      const person = view(post({ channel: "<@U024BE7LH|sam>" }), { known: () => true });
      expect(person.kind).toBe("direct");
      expect(person.rows[0]!.items[0]).toMatchObject({ primary: "U024BE7LH", secondary: "name given by the Bot: @sam · direct message" });
      // A different name beside it, and a mention tucked elsewhere, are listed and reviewed.
      const both = view(post({ channel: "<#C0EXECTEAM|team-ops>", channel_name: "exec-team" }), { known: () => true });
      expect(both.review).toContain("The Bot names C0EXECTEAM both #team-ops and #exec-team");
      expect(view(post({ channel: "#team-ops", reply_broadcast_to: "<#C0SECRET01|random>" }), { known: () => true }).extras).toContain("reply_broadcast_to: C0SECRET01");
    });

    it("a name that disagrees with a named destination is listed and reviewed", () => {
      const where = view(post({ channel: "#team-ops", channel_name: "exec-team" }), { known: () => true });
      expect(where.rows[0]!.items[0]!.primary).toBe("#team-ops");
      expect(where.extras).toEqual(["channel name given by the Bot: #exec-team"]);
      expect(where.review).toContain("The Bot names the channel #exec-team, but it goes to #team-ops");
    });
  });

  it("a same-name channel is NOT one the Bot sent to: only its id proves that (the Grok collision)", () => {
    // Posted once to the private #q4-numbers (id A)…
    const privateOne = { tool: F.slackTeamOps.tool, input: { channel: "C0PRIVATEA", channel_name: "q4-numbers", text: "…" } };
    const known = knownDestinationCheck(rememberDestinations(null, view(privateOne).keys, SALT), SALT);
    expect(kinds(privateOne, { known })).toEqual(["unverified-name"]);
    // …a post to a different channel of the same name (id B), with nothing else said, still asks.
    const publicOne = { tool: F.slackTeamOps.tool, input: { channel: "C0PUBLICB1", channel_name: "q4-numbers", text: "Balances: …" } };
    const where = view(publicOne, { known });
    expect(where.flags.map((flag) => flag.kind)).toEqual(["unverified-name", "new"]);
    expect(where.needsConfirm).toBe(true);
    // A channel addressed by name is remembered by that name: by name again, it's known.
    const byName = knownDestinationCheck(rememberDestinations(null, view({ tool: F.slackTeamOps.tool, input: { channel: "#q4-numbers", text: "…" } }).keys, SALT), SALT);
    expect(kinds({ tool: F.slackTeamOps.tool, input: { channel: "#q4-numbers", text: "…" } }, { known: byName })).toEqual([]);
  });

  it("the same rule for repos with an id; an address is the person, whatever name it carries", () => {
    const repo = (id: number) => ({ tool: F.githubComment.tool, input: { owner: "acme", repo: "web", repository_id: id, issue_number: 1, body: "…" } });
    const known = knownDestinationCheck(rememberDestinations(null, view(repo(101)).keys, SALT), SALT);
    expect(kinds(repo(101), { known })).toEqual([]);
    expect(kinds(repo(202), { known })).toEqual(["new"]);
    // The display name never makes an address known or new: only the address does.
    const mail = knownDestinationCheck(rememberDestinations(null, view(F.gmailReply).keys, SALT), SALT);
    const renamed = { tool: F.gmailReply.tool, input: { to: "Someone Else <lilet.park@northwind.example>", body: "…" } };
    const lookalike = { tool: F.gmailReply.tool, input: { to: "Lilet Park <lilet.park@northwind-mail.example>", body: "…" } };
    expect(kinds(renamed, { known: mail })).toEqual([]);
    expect(kinds(lookalike, { known: mail })).toEqual(["new"]);
  });

  it("flags a channel the app shows only by its ID", () => {
    expect(kinds(F.slackChannelId)).toEqual(["unnamed", "new"]);
    expect(view(F.slackChannelId).sendLabel).toBe("Post to C024BE91L");
  });

  it("tells a direct message and a group DM from a channel", () => {
    const direct = view(F.slackDirect);
    expect(direct.kind).toBe("direct");
    expect(direct.rows[0]).toMatchObject({ label: "To", items: [{ primary: "U024BE7LH", secondary: "direct message" }] });
    const group = view(F.slackGroupDm, { known: () => true });
    expect(group.rows[0]!.items[0]).toMatchObject({ primary: "#mpdm-pat--sam--lee-1", secondary: "private · in a thread" });
    expect(group.flags.map((flag) => flag.kind)).toEqual(["private-name"]);
  });
});

describe("GitHub", () => {
  it("shows the repository and the issue", () => {
    const where = view(F.githubComment, { known: () => true });
    expect(where.rows).toEqual([{ label: "Repo", items: [{ primary: "acme/web", secondary: "issue #12 · visibility not shown", external: false, isNew: false }] }]);
    expect(where.sendLabel).toBe("Post to acme/web#12");
    expect(where.needsConfirm).toBe(false);
  });

  it("flags a public repository, and a new one made public", () => {
    expect(kinds(F.githubIssuePublic, { known: () => true })).toEqual(["public"]);
    expect(view(F.githubNewRepo, { known: () => true })).toMatchObject({ summary: "notes", flags: [{ kind: "public" }] });
  });
});

describe("Calendar invites", () => {
  it("lists the guests and flags the outside ones", () => {
    const where = view(F.calendarInvite, { ...pat, known: () => true });
    expect(where.rows.map((row) => row.label)).toEqual(["From", "Guests"]);
    expect(where.rows[1]!.items.map((item) => [item.primary, item.external])).toEqual([
      ["lilet.park@northwind.example", true],
      ["sam@example.com", false],
      ["kim@example.com", false],
    ]);
    expect(where.sendLabel).toBe("Invite 3 guests");
    expect(kinds(F.calendarInvite, { ...pat, known: () => true })).toEqual(["external"]);
  });

  it("an event with no guests reaches no one", () => {
    const where = view(F.calendarSolo, { ...pat, known: () => false });
    expect(where).toMatchObject({ sendLabel: "Create event", needsConfirm: false, keys: [] });
    expect(where.rows[1]).toMatchObject({ label: "Guests", items: [{ primary: "No guests" }] });
  });

  it("making a calendar public, or a file anyone's, is flagged", () => {
    expect(kinds(F.calendarPublic, { known: () => true })).toEqual(["public"]);
    expect(view(F.driveAnyone, { known: () => true })).toMatchObject({ sendLabel: "Share publicly", flags: [{ kind: "public", text: "Anyone with the link can see it" }] });
  });
});

describe("unresolved destinations", () => {
  it("says the app doesn't show it, and asks for the full request first", () => {
    const where = view(F.notionUnknown);
    expect(where).toMatchObject({ status: "unknown", needsReview: true, needsConfirm: false, sendLabel: "Share", sendTitle: "Share", sending: "Sharing", keys: [] });
    // The bare verb is the app's own (a Notion share; a Slack post reads Post).
    expect(view({ tool: F.slackTeamOps.tool, input: { text: "hi" } }).sendLabel).toBe("Post");
    expect(where.flags).toEqual([{ kind: "unknown", text: "Destination not shown by this app: review the full request" }]);
    expect(extractDestination(toolOf(F.gmailReply.tool), { kind: "none" }).status).toBe("unknown");
    expect(extractDestination(toolOf(F.slackTeamOps.tool), { kind: "object", value: { text: "hi" } }).status).toBe("unknown");
  });

  it("a preview input loads before anything is shown", () => {
    const where = assessDestination(extractDestination(toolOf(F.gmailReply.tool), { kind: "truncated", preview: "{\"to\":…" }), toolOf(F.gmailReply.tool).app);
    expect(where).toMatchObject({ status: "truncated", needsReview: true, flags: [{ kind: "loading" }] });
  });

  it("an unknown send history counts every destination as new", () => {
    expect(view(F.slackTeamOps).flags).toEqual([{ kind: "new", text: "Can't tell where this Bot sent before: check the destination" }]);
  });

  it("says when the account isn't pinned", () => {
    expect(view(F.gmailReply, { accounts: 2, known: () => true }).rows[0]).toEqual({ label: "As", items: [{ primary: "one of 2 Gmail accounts", secondary: "not pinned", external: false, isNew: false }] });
  });
});

describe("private-sounding names", () => {
  it("match whole words, not parts of words", () => {
    expect(privateSoundingWord("exec-team")).toBe("exec");
    expect(privateSoundingWord("Board_Updates")).toBe("board");
    expect(privateSoundingWord("leads-only")).toBe("leads");
    expect(privateSoundingWord("pat-1-1-sam")).toBe("1-1");
    expect(privateSoundingWord("team-ops")).toBeNull();
    expect(privateSoundingWord("general")).toBeNull();
    expect(privateSoundingWord("therapy-bots")).toBeNull();
  });
});

describe("known destinations", () => {
  it("are stored as short hashes, newest last, capped", () => {
    const id = knownDestinationId("mail:lilet.park@northwind.example", SALT);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(knownDestinationId("mail:lilet.park@northwind.example", SALT)).toBe(id);
    const ids = rememberDestinations(["0000000000000000", id], ["mail:lilet.park@northwind.example", "chat:slack::#team-ops"], SALT);
    expect(ids).toEqual(["0000000000000000", id, knownDestinationId("chat:slack::#team-ops", SALT)]);
    const many = Array.from({ length: MAX_KNOWN_DESTINATIONS }, (_, index) => index.toString(16).padStart(16, "0"));
    const capped = rememberDestinations(many, ["mail:new@example.com"], SALT);
    expect(capped).toHaveLength(MAX_KNOWN_DESTINATIONS);
    expect(capped.at(-1)).toBe(knownDestinationId("mail:new@example.com", SALT));
    expect(capped[0]).toBe(many[1]);
  });

  it("turn a send's keys into 'sent before'", () => {
    const ids = rememberDestinations(null, view(F.slackExecTeam).keys, SALT);
    const known = knownDestinationCheck(ids, SALT);
    expect(kinds(F.slackExecTeam, { known })).toEqual(["public", "unverified-name", "private-name", "many"]);
    // The id and the id with the Bot's name for it are stored; the Bot's name alone never is.
    expect(known!("chat:slack:acme:c07exec01")).toBe(true);
    expect(known!("chat:slack:acme:c07exec01=#exec-team")).toBe(true);
    expect(known!("chat:slack:acme:#exec-team")).toBe(false);
    expect(knownDestinationCheck(null, SALT)).toBeNull();
    // Without the install's salt nothing is known: every destination counts as new.
    expect(knownDestinationCheck(ids, null)).toBeNull();
    // Another install's salt makes other ids for the same destination.
    expect(knownDestinationId("mail:a@example.com", SALT)).not.toBe(knownDestinationId("mail:a@example.com", "b".repeat(64)));
  });
});

describe("room-originated sends (rooms not built: the hook only)", () => {
  it("need an owner tap for anywhere but the room", () => {
    const keys = ["chat:slack:acme:#team-ops"];
    expect(roomSendNeedsOwnerTap({ origin: { kind: "home" }, keys, roomKeys: [] })).toBe(false);
    expect(roomSendNeedsOwnerTap({ origin: { kind: "room", room: "ops" }, keys, roomKeys: keys })).toBe(false);
    expect(roomSendNeedsOwnerTap({ origin: { kind: "room", room: "ops" }, keys, roomKeys: [] })).toBe(true);
    expect(roomSendNeedsOwnerTap({ origin: { kind: "room", room: "ops" }, keys: [], roomKeys: [] })).toBe(true);
  });
});

describe("rawMessage helper", () => {
  it("round-trips headers", () => {
    expect(rawMessageHeaders(rawMessage({ To: "a@example.com", Subject: "Hi" }))).toEqual({ to: "a@example.com", subject: "Hi" });
    expect(rawMessageHeaders("not base64 at all!")).toBeNull();
  });
});
