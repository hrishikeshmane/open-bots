/**
 * A destination assessed for the draft card (the second half of destination.ts's example): the
 * From / To / Channel rows, the flags (external, many, public, private-sounding, new, unnamed),
 * the app's own send words, whether a risky case needs a tap first, and the keys a send adds to
 * the Bot's known destinations. Pure; it reads destination.ts's shapes, never the other way.
 */
import { classVerb, type ConnectorApp } from "./connectors.ts";
import { domainToAscii } from "./punycode.ts";
import { lookalikeProblem, shownValue, safeText } from "./safeText.ts";
import { type DestinationKind, type DestinationRecipient, type DestinationChannel, type DestinationRepo, type DraftDestination, EMAIL } from "./destinationInput.ts";

// ---------------------------------------------------------------- assessing it

export interface DestinationContext {
  /** The account the app acts as (Executor's account label: an email for Google). */
  readonly account?: string | null | undefined;
  /** Linked accounts when none is pinned for this Bot (Executor picks one). */
  readonly accounts?: number | undefined;
  /** Whether the Bot already sent to a known-destination key; null or absent: unknown, every one is new. */
  readonly known?: ((key: string) => boolean) | null | undefined;
  /** More domains that are yours (aliases) besides the account's. */
  readonly ownDomains?: ReadonlyArray<string> | undefined;
  /** More than this many people addressed is flagged (default 5). */
  readonly maxRecipients?: number | undefined;
  /** A channel with more members than this is flagged (default 25). */
  readonly maxMembers?: number | undefined;
  /**
   * The service's own name for a channel id, from Executor or the connector manifest (none
   * resolves channel ids yet): only such a name is shown as the channel; the Bot's isn't.
   */
  readonly resolveChannelName?: ((app: string, workspace: string | null, id: string) => string | null) | undefined;
}

export type DestinationFlagKind =
  | "external"
  | "many"
  | "public"
  | "forward"
  | "private-name"
  /** A channel name that is only the Bot's word for the id. */
  | "unverified-name"
  /** This id was sent to before, under another name (or none). */
  | "renamed"
  /** Drawn like something else: confusable letters, mixed scripts, hidden characters, punycode. */
  | "lookalike"
  | "new"
  | "unnamed"
  | "unknown"
  | "loading";

export interface DestinationFlag {
  readonly kind: DestinationFlagKind;
  readonly text: string;
}

export interface DestinationItem {
  /** The address, `#channel`, `owner/repo`: what is shown first, never the display name alone. */
  readonly primary: string;
  /** The name the input gave, the workspace, "public · 240 members"… */
  readonly secondary: string | null;
  readonly external: boolean;
  /** The Bot never sent here (or that is unknown). */
  readonly isNew: boolean;
}

export interface DestinationRow {
  /** "From", "As", "To", "Cc", "Bcc", "Guests", "Channel", "Repo", "Calendar", "Shared". */
  readonly label: string;
  readonly items: ReadonlyArray<DestinationItem>;
}

export interface DestinationView {
  readonly status: DraftDestination["status"];
  readonly kind: DestinationKind;
  readonly rows: ReadonlyArray<DestinationRow>;
  /** One line for the confirm control and the button's title: "#team-ops in Acme", "3 people". */
  readonly summary: string;
  /** "Post to #team-ops", "Send to lilet.park@northwind.example", "Invite 3 guests", or the bare verb: the app's own verb (QA R3-005). */
  readonly sendLabel: string;
  /** The same action with the whole destination, for the button's title ("Post to C07EXEC01 in Acme"). */
  readonly sendTitle: string;
  /** While it goes: "Posting", "Sending", "Inviting", "Sharing"… */
  readonly sending: string;
  readonly flags: ReadonlyArray<DestinationFlag>;
  /** A risky case: the destination must be tapped (confirmed) before Send works. */
  readonly needsConfirm: boolean;
  /**
   * Fail closed: nothing says where it goes, it isn't loaded yet, or something in the input isn't
   * accounted for (`review`, `extras`): "View full request" must be opened before Send works.
   */
  readonly needsReview: boolean;
  /** Why the full request must be read ("The raw message has 2 To headers"…); empty when it needn't. */
  readonly review: ReadonlyArray<string>;
  /** Destination-looking values the rows don't show (also the "Also in the request" row). */
  readonly extras: ReadonlyArray<string>;
  /** Known-destination keys this send adds once it went (see `knownDestinationId`). */
  readonly keys: ReadonlyArray<string>;
}

/**
 * Where a draft went, short and safe, for its outcome line ("Discarded the email to Lilet Park
 * + 11 others", "Posted to #team-ops"; QA R3-003, R3-006): the first person by name (escaped)
 * or address, then a count; a channel id-first as on the card; null when the input names nowhere.
 */
export function destinationShortLabel(destination: DraftDestination): string | null {
  if (destination.status !== "resolved") return null;
  const seen = new Set<string>();
  const people = destination.recipients.filter((recipient) => (seen.has(recipient.address) ? false : (seen.add(recipient.address), true)));
  if (people.length > 0) {
    const first = people[0]!;
    const label = shorten(first.name !== null ? safeText(first.name) : shownValue(first.address, { beside: false }), 40);
    const others = people.length - 1;
    return others === 0 ? label : `${label} + ${others} other${others === 1 ? "" : "s"}`;
  }
  const channel = destination.channel;
  if (channel !== null) {
    const sigil = destination.kind === "direct" ? "@" : "#";
    return shorten(shownValue(channel.name !== null && !channel.nameFromBot ? `${sigil}${channel.name}` : (channel.id ?? `${sigil}${channel.name}`), { beside: false }), 40);
  }
  if (destination.repo !== null) return shorten(shownValue(destination.repo.full, { beside: false }), 40);
  if (destination.target !== null) return shorten(shownValue(destination.target, { beside: false }), 40);
  return null;
}

/** Webmail domains: on these everyone else is someone else, so "external" says nothing. */
export const SHARED_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com", "icloud.com",
  "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "gmx.de", "fastmail.com",
  "hey.com", "zoho.com", "yandex.com", "yandex.ru", "mail.com", "tutanota.com", "qq.com", "163.com",
]);

/** Words that make a channel or group name sound private or personal (the Grok "CFO" case: "Exec-team"). */
const PRIVATE_WORDS = new Set([
  "exec", "execs", "executive", "executives", "leadership", "leaders", "leads", "board", "founder", "founders", "cofounders",
  "family", "fam", "personal", "private", "priv", "confidential", "secret", "hr", "payroll", "salary", "salaries", "comp",
  "compensation", "legal", "finance", "finances", "investor", "investors", "bank", "banking", "me", "mine", "my", "inner",
  "mgmt", "management", "1on1", "oneonone", "only",
]);

/** Why a name sounds private ("exec"), or null. Slack's group-DM names (`mpdm-…`) always do. */
export function privateSoundingWord(name: string): string | null {
  const lower = name.toLowerCase().replace(/^#/, "");
  if (/^mpdm-/.test(lower) || /^dm-/.test(lower)) return lower.split("-")[0]!;
  if (/(^|[^a-z0-9])(1-1|1-on-1|one-on-one)([^a-z0-9]|$)/.test(lower)) return "1-1";
  return lower.split(/[^a-z0-9]+/).find((word) => PRIVATE_WORDS.has(word)) ?? null;
}

const domainOf = (address: string | null | undefined): string | null =>
  address && EMAIL.test(address.trim()) ? address.trim().split("@")[1]!.toLowerCase() : null;

/** Same organization: the same domain or one inside the other, compared in ASCII (an IDN and its punycode are one). */
const sameOrg = (a: string, b: string) => {
  const [x, y] = [domainToAscii(a), domainToAscii(b)];
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
};

const shorten = (value: string, max = 34) => (value.length <= max ? value : `${value.slice(0, max - 1)}…`);

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The busy label for a button's phrase: "Post to" → "Posting", "Create event" → "Creating". */
const gerundOf = (phrase: string) => {
  const verb = phrase.split(" ")[0]!.toLowerCase();
  return capitalize(`${verb.endsWith("e") ? verb.slice(0, -1) : verb}ing`);
};

/** An address cut in its local part, so the domain (what says where it goes) always shows. */
const shortAddress = (address: string, max = 40) => {
  if (address.length <= max || !EMAIL.test(address)) return shorten(address, max);
  const [local, domain] = [address.slice(0, address.lastIndexOf("@")), address.slice(address.lastIndexOf("@"))];
  return domain.length >= max - 4 ? shorten(address, max) : `${local.slice(0, Math.max(3, max - domain.length - 1))}…${domain}`;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const RECIPIENT_LABEL: Readonly<Record<DestinationRecipient["field"], string>> = { to: "To", cc: "Cc", bcc: "Bcc", guest: "Guests", forward: "Forward to", share: "Shared with" };

/**
 * The key one destination unit is remembered by (lowercased; never stored as is, see
 * `knownDestinationId`). A person is their address, never the display name the input gave.
 */
const recipientKey = (recipient: DestinationRecipient) => {
  const address = recipient.address.toLowerCase();
  const at = address.lastIndexOf("@");
  // The domain in ASCII: "bücher.example" and "xn--bcher-kva.example" are one mailbox.
  return `mail:${at < 0 ? address : `${address.slice(0, at)}@${domainToAscii(address.slice(at + 1))}`}`;
};

/**
 * A unit's keys, and the ones that decide "sent before". Both are remembered, but an ID, when the
 * input has one, is the only proof: a name says nothing about WHICH channel or repo (the Grok
 * "CFO" collision: a public channel named like the private one the Bot posted to). The name is
 * the fallback only for an input without an ID.
 */
interface UnitKeys {
  readonly keys: ReadonlyArray<string>;
  readonly lookup: ReadonlyArray<string>;
}

function byIdThenName(id: string | null, name: string | null, key: (part: string) => string): UnitKeys {
  const idKey = id === null ? null : key(id.toLowerCase());
  const nameKey = name === null ? null : key(name.toLowerCase());
  const keys = [idKey, nameKey].filter((value): value is string => value !== null);
  return { keys, lookup: idKey !== null ? [idKey] : keys };
}

/**
 * A channel's keys. A name that is only the Bot's word for the id is never remembered as the
 * channel (a later post by that name alone isn't "sent before"); it is remembered with the id
 * (`pair`), so a different name for the same id next time shows (`renamed`).
 */
function channelKeys(app: string, channel: DestinationChannel, direct: boolean): UnitKeys & { readonly pair: string | null } {
  const where = (channel.workspace ?? "").toLowerCase();
  const shown = channel.name === null ? null : `${direct ? "@" : "#"}${channel.name.toLowerCase()}`;
  const idKey = channel.id === null ? null : `chat:${app}:${where}:${channel.id.toLowerCase()}`;
  const pair = idKey !== null && shown !== null ? `${idKey}=${shown}` : null;
  if (channel.nameFromBot && idKey !== null) return { keys: [idKey, ...(pair === null ? [] : [pair])], lookup: [idKey], pair };
  return { ...byIdThenName(channel.id, shown, (part) => `chat:${app}:${where}:${part}`), pair };
}

function repoKeys(app: string, repo: DestinationRepo): UnitKeys {
  return byIdThenName(repo.id === null ? null : `id:${repo.id}`, repo.full, (part) => `code:${app}:${part}`);
}

/**
 * The destination with what makes it risky, given who you are and where the Bot sent before.
 * Every flag but `unknown`/`loading` needs one tap on the destination (needsConfirm); those two
 * need the full request opened (needsReview). Unknown history (`known` absent) counts as new.
 */
export function assessDestination(destination: DraftDestination, app: Pick<ConnectorApp, "slug" | "label" | "kind">, context: DestinationContext = {}): DestinationView {
  const flags: Array<DestinationFlag> = [];
  const rows: Array<DestinationRow> = [];
  const keys: Array<string> = [];
  const known = context.known ?? null;
  const isKnown = (unitKeys: ReadonlyArray<string>) => known !== null && unitKeys.some((key) => known(key));
  const newUnits: Array<string> = [];
  let units = 0;
  // One verb per app, the "Can access" line's ("Post" in Slack, "Invite" in Calendar; QA R3-005).
  const Verb = capitalize(classVerb("outbound", app.kind)[0]);
  // Every destination is named through `show` (escaped, IDN beside); look-alikes are noted as it goes.
  const lookalikes: Array<string> = [];
  const show = (value: string, options?: { readonly beside?: boolean }) => {
    const problem = lookalikeProblem(value);
    if (problem !== null) lookalikes.push(problem);
    return shownValue(value, options);
  };

  if (destination.status !== "resolved") {
    const loading = destination.status === "truncated";
    return {
      status: destination.status,
      kind: destination.kind,
      rows: [],
      summary: loading ? "Loading the destination…" : "Destination not shown",
      sendLabel: Verb,
      sendTitle: Verb,
      sending: gerundOf(Verb),
      flags: [loading ? { kind: "loading", text: "Loading the full request…" } : { kind: "unknown", text: "Destination not shown by this app: review the full request" }],
      needsConfirm: false,
      needsReview: true,
      review: loading ? [] : destination.review,
      extras: loading ? [] : destination.extras,
      keys: [],
    };
  }

  const account = context.account?.trim() || null;
  const review = [...destination.review];
  // A raw message that names its own sender: it must be the account it goes out as.
  if (destination.claimedFrom !== null && destination.claimedFrom.toLowerCase() !== account?.toLowerCase()) {
    review.push(account === null ? `The message says it's from ${destination.claimedFrom}` : `The message says it's from ${destination.claimedFrom}, not ${account}`);
  }
  const accountDomain = domainOf(account);
  const own = [...(accountDomain !== null && !SHARED_MAIL_DOMAINS.has(accountDomain) ? [accountDomain] : []), ...(context.ownDomains ?? []).map((domain) => domain.toLowerCase())];
  if (account !== null) rows.push({ label: destination.kind === "email" || destination.kind === "invite" ? "From" : "As", items: [{ primary: account, secondary: null, external: false, isNew: false }] });
  else if ((context.accounts ?? 0) > 1) rows.push({ label: "As", items: [{ primary: `one of ${context.accounts} ${app.label} accounts`, secondary: "not pinned", external: false, isNew: false }] });

  let summary = "";
  // The button: `phrase` plus a short target (or the phrase alone); its title takes the whole summary.
  let phrase = Verb;
  let labelTarget: string | null = null;

  // People: mail recipients, guests, shares.
  const people = destination.recipients;
  const seen = new Set<string>();
  const unique = people.filter((recipient) => (seen.has(recipient.address) ? false : (seen.add(recipient.address), true)));
  const externals = unique.filter(
    (recipient) => recipient.domain !== null && own.length > 0 && !own.some((domain) => sameOrg(recipient.domain!, domain)) && recipient.address !== account?.toLowerCase(),
  );
  for (const field of ["to", "cc", "bcc", "guest", "forward", "share"] as const) {
    const group = people.filter((recipient) => recipient.field === field);
    if (group.length === 0) continue;
    rows.push({
      label: RECIPIENT_LABEL[field],
      items: group.map((recipient) => {
        const key = recipientKey(recipient);
        const fresh = !isKnown([key]);
        return { primary: show(recipient.address), secondary: recipient.name === null ? null : safeText(recipient.name), external: externals.includes(recipient), isNew: fresh };
      }),
    });
  }
  for (const recipient of unique) {
    const key = recipientKey(recipient);
    keys.push(key);
    units += 1;
    if (!isKnown([key])) newUnits.push(show(recipient.address));
  }
  if (externals.length > 0) {
    // Escaped like the address (whose own look-alike flag already covers it).
    const domains = [...new Set(externals.map((recipient) => shownValue(recipient.domain!)))];
    flags.push({ kind: "external", text: `${externals.length === 1 ? "External recipient" : `${externals.length} external recipients`} (${domains.slice(0, 3).join(", ")}${domains.length > 3 ? "…" : ""})` });
  }
  const maxRecipients = context.maxRecipients ?? 5;
  if (unique.length > maxRecipients) flags.push({ kind: "many", text: `${unique.length} recipients` });
  if (people.some((recipient) => recipient.field === "forward")) {
    flags.push({ kind: "forward", text: "Sends your mail on to someone else, from now on" });
  }

  if (destination.kind === "email" || (destination.kind === "direct" && destination.channel === null)) {
    summary = unique.length === 1 ? show(unique[0]!.address) : plural(unique.length, "person", "people");
    const sharing = people.length > 0 && people.every((recipient) => recipient.field === "share");
    phrase = sharing ? "Share with" : `${Verb} to`;
    labelTarget = unique.length === 1 ? shortAddress(show(unique[0]!.address, { beside: false })) : summary;
  }

  if (destination.kind === "invite") {
    if (destination.target !== null) {
      const key = `calendar:${app.slug}:${destination.target.toLowerCase()}`;
      const fresh = !isKnown([key]);
      rows.push({ label: "Calendar", items: [{ primary: show(destination.target), secondary: null, external: false, isNew: fresh }] });
      keys.push(key);
      units += 1;
      if (fresh) newUnits.push(show(destination.target));
    }
    if (unique.length === 0 && destination.target === null) {
      rows.push({ label: "Guests", items: [{ primary: "No guests", secondary: "only on your calendar", external: false, isNew: false }] });
      summary = "your calendar";
      phrase = "Create event";
    } else {
      summary = unique.length === 1 ? show(unique[0]!.address) : unique.length > 1 ? plural(unique.length, "guest") : show(destination.target!);
      phrase = unique.length > 0 ? "Invite" : "Add to";
      labelTarget = unique.length > 0 ? (unique.length === 1 ? shortAddress(show(unique[0]!.address, { beside: false })) : summary) : shorten(summary);
    }
  }

  // Channels and direct messages.
  const resolvedChannel = destination.channel;
  if (resolvedChannel !== null) {
    const direct = destination.kind === "direct";
    // An Executor or manifest lookup (when one exists) makes the name the service's own.
    const looked = resolvedChannel.id !== null ? (context.resolveChannelName?.(app.slug, resolvedChannel.workspace, resolvedChannel.id) ?? null) : null;
    const channel: DestinationChannel = looked !== null ? { ...resolvedChannel, name: looked.replace(/^#/, ""), nameFromBot: false } : resolvedChannel;
    const botsWord = channel.nameFromBot && channel.name !== null ? show(`${direct ? "@" : "#"}${channel.name}`) : null;
    // The id first while the name is only the Bot's word for it.
    const display = show(channel.name !== null && !channel.nameFromBot ? `${direct ? "@" : "#"}${channel.name}` : channel.id!);
    const id = channel.id === null ? null : show(channel.id);
    // A row detail, not a flag, when the input doesn't say (every Slack post would warn otherwise).
    // The raw id stays in View full request: here it is noise beside a resolved name.
    const details = [
      botsWord === null ? null : `name given by the Bot: ${botsWord}`,
      channel.workspace === null ? null : safeText(channel.workspace),
      direct ? "direct message" : (channel.visibility ?? "visibility not shown"),
      channel.members !== null ? plural(channel.members, "member") : null,
      // thread-copy-ok: a Slack thread, the app's own word (not a chat).
      channel.thread ? "in a thread" : null,
    ].filter(Boolean);
    const unit = channelKeys(app.slug, channel, direct);
    const fresh = !isKnown(unit.lookup);
    rows.push({ label: direct ? "To" : "Channel", items: [{ primary: display, secondary: details.join(" · ") || null, external: false, isNew: fresh }] });
    keys.push(...unit.keys);
    units += 1;
    if (fresh) newUnits.push(display);
    if (looked !== null && resolvedChannel.nameFromBot && resolvedChannel.name !== null && resolvedChannel.name.toLowerCase() !== channel.name!.toLowerCase()) {
      flags.push({ kind: "unverified-name", text: `The Bot calls it ${show(`#${resolvedChannel.name}`)}, but ${id} is ${show(`#${channel.name}`)}` });
    } else if (botsWord !== null) {
      flags.push({ kind: "unverified-name", text: `${botsWord} is the Bot's name for ${id}: ${app.label} hasn't confirmed it` });
      // Sent to this id before, never under this name: a channel renamed, or a name made up.
      if (!fresh && unit.pair !== null && !isKnown([unit.pair])) flags.push({ kind: "renamed", text: `This Bot sent to ${id} before, but not as ${botsWord}` });
    }
    if (channel.name === null) flags.push({ kind: "unnamed", text: `${app.label} gave only an ID (${shorten(id!, 24)}), not a name` });
    if (!direct && channel.visibility === "public") flags.push({ kind: "public", text: "Public channel" });
    const word = channel.name !== null ? privateSoundingWord(channel.name) : null;
    if (word !== null) flags.push({ kind: "private-name", text: `“${show(`${direct ? "@" : "#"}${channel.name}`)}” sounds like a private or personal group (${word})` });
    const maxMembers = context.maxMembers ?? 25;
    if (channel.members !== null && channel.members > maxMembers) flags.push({ kind: "many", text: `Reaches ${plural(channel.members, "person", "people")}` });
    summary = channel.workspace !== null ? `${display} in ${safeText(channel.workspace)}` : display;
    phrase = `${Verb} to`;
    labelTarget = shorten(display, 28);
  }

  // Repositories.
  const repo = destination.repo;
  if (repo !== null) {
    const unit = repoKeys(app.slug, repo);
    const fresh = !isKnown(unit.lookup);
    const full = show(repo.full);
    rows.push({ label: "Repo", items: [{ primary: full, secondary: [repo.target, repo.visibility ?? "visibility not shown"].filter(Boolean).join(" · "), external: false, isNew: fresh }] });
    keys.push(...unit.keys);
    units += 1;
    if (fresh) newUnits.push(full);
    if (repo.visibility === "public") flags.push({ kind: "public", text: "Public repository: anyone can see it" });
    const number = repo.target?.match(/#(\d+)$/)?.[1];
    summary = number ? `${full}#${number}` : full;
    phrase = `${Verb} to`;
    labelTarget = shorten(summary, 30);
  }

  // Shares to a domain, links, webhooks, other apps' own words.
  if (destination.kind === "other" || (destination.target !== null && destination.kind !== "invite")) {
    if (destination.target !== null) {
      const key = `other:${app.slug}:${destination.target.toLowerCase()}`;
      const fresh = !isKnown([key]);
      const target = show(destination.target);
      rows.push({ label: "To", items: [{ primary: target, secondary: null, external: false, isNew: fresh }] });
      keys.push(key);
      units += 1;
      if (fresh) newUnits.push(target);
      summary = summary || target;
      if (labelTarget === null && phrase === Verb) {
        phrase = `${Verb} to`;
        labelTarget = shorten(show(destination.target, { beside: false }));
      }
    }
  }
  if (destination.publicLink) {
    rows.push({ label: "Shared with", items: [{ primary: "Anyone with the link", secondary: null, external: true, isNew: false }] });
    flags.push({ kind: "public", text: "Anyone with the link can see it" });
    summary = summary || "anyone with the link";
    if (labelTarget === null && phrase === Verb) phrase = "Share publicly";
  }

  if (newUnits.length > 0) {
    flags.push({
      kind: "new",
      text: known === null
        ? "Can't tell where this Bot sent before: check the destination"
        : newUnits.length === 1
          ? `First time this Bot sends to ${shorten(newUnits[0]!, 40)}`
          : newUnits.length === units
            ? "First time this Bot sends to any of these"
            : `First time this Bot sends to ${newUnits.length} of these ${units}`,
    });
  }

  // Look-alikes (noted by `show`): flagged, and the full request is required (AGENTS.md
  // "Visible scoping"; QA R3-003): what the destination really says is in the request.
  const drawnLike = [...new Set(lookalikes)];
  for (const problem of drawnLike) flags.push({ kind: "lookalike", text: problem });
  if (drawnLike.length > 0) review.push(`${drawnLike.length === 1 ? "A destination is" : "Destinations are"} drawn like something else, or hide characters`);

  // Order: what can't be undone first.

  const ORDER: ReadonlyArray<DestinationFlagKind> = ["lookalike", "forward", "public", "unverified-name", "renamed", "private-name", "external", "many", "unnamed", "new"];
  flags.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  // What the rows don't account for is listed, and the full request must be read.
  const extras = destination.extras;
  if (extras.length > 0) {
    rows.push({ label: "Also in the request", items: extras.map((extra) => ({ primary: safeText(extra), secondary: null, external: false, isNew: false })) });
    review.push(`${extras.length === 1 ? "Something else in the request looks" : `${extras.length} more things in the request look`} like a destination`);
  }
  return {
    status: "resolved",
    kind: destination.kind,
    rows,
    summary: summary || "this destination",
    sendLabel: labelTarget === null ? phrase : `${phrase} ${labelTarget}`,
    sendTitle: labelTarget === null ? phrase : `${phrase} ${summary || "this destination"}`,
    sending: gerundOf(phrase),
    flags,
    needsConfirm: flags.length > 0,
    needsReview: review.length > 0,
    review: [...new Set(review)],
    extras,
    keys: [...new Set(keys)],
  };
}
