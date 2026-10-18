// Saved rules, the `destination` kind (docs/hld/saved-rules.md §5.4; Fable round 1 change 8 and
// Q5): one connector send tool of one Bot to one destination the Bot already sent to from a card,
// a destination that is provably the user's own side. The draft card's own logic decides, loaded
// from bot-kit (as limits/kit.mjs loads the limits): `presentOutboundDraft`, `assessDestination`,
// `knownDestinationId`, so what a rule answers is what bot-web's card calls clean.
//
// Offered (and matched again at every use) only when:
//   - the tool is one the Bot's rules manifest classes `outbound` (never destructive, financial or
//     a guess from the name), and the Bot's grant for that app still includes `outbound`;
//   - the card is clean: resolved, no flag at all (external, many, public, private-name, new,
//     unnamed, look-alike, renamed, unverified name, forward…), nothing to review, nothing extra;
//   - it goes to ONE place, and something other than the Bot's own input shows that place is
//     internal (Fable Q5: external recipients never qualify in v1; step 4 review): only an email
//     (or an invitation) to the address the app sends as (Executor's account label), or to an
//     address in that account's own domain (never a webmail domain). A direct message never
//     qualifies (nothing but the Bot's input says who a handle, id or number reaches), and neither
//     does a channel or a repository: whether one is private, internal or shared is only the Bot's
//     word (`is_private`, `channel_type`, a `G…` id) until a lookup by the service confirms it,
//     and none exists yet. Shares to a domain, links, webhooks and other calendars never do;
//   - the destination is already in BotState `knownDestinations` (no flag "new").
// Saved as `{ app, tool, destinationId }`: `destinationId` is the install-salted 16-hex id of the
// destination's keys (bot-kit `knownDestinationId`), so no address is in the rule store. The body
// is never matched: the card and the Rules page say so ("can send anything there"), every use in a
// routine is pushed, and a rule answers at most RULE_DAILY_CAP sends a day (change 8). A refusal
// that no later card can change (`standing: true`: the tool, the grant, the kind of place) is said
// on the card, so the user knows why there is no "Always allow".
import { importKit } from "../kit.mjs";

/**
 * Most uses one rule gets in any 24 hours where the body or the URL is unmatched: a destination
 * rule's sends (all of them), a web-host rule's fetches in routine runs (step 4 review). Past it the
 * card asks (Fable round 1 change 8).
 */
export const RULE_DAILY_CAP = 20;
export const DAY_MS = 24 * 60 * 60 * 1000;

const KIT = ["bot-kit/chat/connectors", "bot-kit/chat/drafts", "bot-kit/chat/destination", "bot-kit/connectors/access", "bot-kit/routines/waits"];
let kit = null;

/** bot-kit's connector, draft, destination, grant-account and routine helpers (loaded on first use). */
export function loadDestinationKit() {
  kit ??= Promise.all(KIT.map((name) => importKit(name))).then((modules) => Object.assign({}, ...modules));
  return kit;
}

const snake = (slug) => String(slug).replace(/[^a-z0-9]+/gi, "_").toLowerCase();
const domainOf = (address) => {
  const at = typeof address === "string" ? address.lastIndexOf("@") : -1;
  return at < 0 ? null : address.slice(at + 1).toLowerCase();
};

/**
 * Why the destination is not one place shown to be internal by something other than the Bot's
 * own input, or null. `destination`: bot-kit's DraftDestination; `account`: the address or name
 * the app sends as (Executor's account label, never the Bot's), or null.
 */
export function internalProblem(destination, account, sharedMailDomains) {
  const recipients = destination.recipients ?? [];
  const units = recipients.length + (destination.channel ? 1 : 0) + (destination.repo ? 1 : 0) + (destination.target !== null && destination.target !== undefined ? 1 : 0);
  if (units !== 1) return units === 0 ? "it names no destination" : "a rule is for one destination; this goes to several";
  if (destination.publicLink) return "anyone with the link could see it";
  if (destination.target !== null && destination.target !== undefined) return "only an email to you or your own domain can be a rule's destination";
  // What the Bot writes in the call (is_private, channel_type, a G… or D… id, mpdm-) is never evidence.
  if (destination.kind === "direct") return "a direct message never gets a rule: nothing but the Bot's request says who it reaches";
  if (destination.channel) return "a channel never gets a rule yet: nothing but the Bot's request says whether it is private to your workspace or shared with others";
  if (destination.repo) return "a repository never gets a rule yet: nothing but the Bot's request says whether it is private";
  if (destination.kind !== "email" && destination.kind !== "invite") return "only an email to you or your own domain can be a rule's destination";
  const recipient = recipients[0];
  if (recipient.field !== "to" && recipient.field !== "guest") return `a ${recipient.field} recipient never gets a rule`;
  if (recipient.domain === null) return "only an email address can be a rule's destination";
  const own = typeof account === "string" ? account.trim().toLowerCase() : "";
  if (own !== "" && recipient.address === own) return null;
  const accountDomain = domainOf(own);
  if (accountDomain === null) return "the account it sends as is not known, so the recipient can't be shown to be yours";
  if (sharedMailDomains.has(accountDomain)) return `only your own address gets a rule on ${accountDomain}`;
  if (recipient.domain !== accountDomain) return "external recipients never get a rule";
  return null;
}

/**
 * Whether a connector call may be (or is still) a destination rule's: `{ ok: true, app, tool,
 * destinationId, exact, summary, label }` or `{ ok: false, reason, standing? }` (`standing`: no
 * later card of this tool and place could qualify; the card says why). `ctx`: `{ catalog }` (the
 * Bot's rules manifest, bot-kit `connectorCatalogFromManifest`), `allowlist` (its grant),
 * `account`/`accounts` (bot-kit `grantAccount`), `knownIds` (BotState `knownDestinations`), `salt`.
 */
export function qualifyDestination(k, toolName, input, ctx) {
  const no = (reason) => ({ ok: false, reason });
  const never = (reason) => ({ ok: false, reason, standing: true });
  if (typeof toolName !== "string" || input === null || typeof input !== "object" || Array.isArray(input)) return no("not a connector call");
  const tool = k.connectorTool(toolName, null, ctx.catalog ?? null);
  if (tool === null) return no("not a connector app's tool");
  if (tool.info === undefined) return no("the Bot's connectors manifest does not know this tool");
  if (tool.info.class !== "outbound") return never(tool.info.class === "destructive" || tool.info.class === "financial" ? `${tool.info.class} actions never get a rule` : "only sends have destination rules");
  const grant = (ctx.allowlist?.apps ?? []).find((app) => snake(app.slug) === snake(tool.app.slug)) ?? null;
  if (grant === null || !Array.isArray(grant.classes) || !grant.classes.includes("outbound")) return never(`the Bot's grant does not include sending in ${tool.app.label}`);
  if (typeof ctx.salt !== "string" || ctx.salt === "") return no("this install has no destination salt");
  const draft = k.presentOutboundDraft(toolName, { kind: "object", value: input }, null, ctx.catalog ?? null);
  if (draft === null) return no("not a draft card");
  // The kind of place first: a channel, a DM or an outside address never qualifies, however clean the card.
  const inside = internalProblem(draft.destination, ctx.account ?? null, k.SHARED_MAIL_DOMAINS);
  if (inside !== null) return never(inside);
  const view = k.assessDestination(draft.destination, draft.app, { account: ctx.account ?? null, accounts: ctx.accounts ?? 0, known: k.knownDestinationCheck(ctx.knownIds ?? null, ctx.salt) });
  if (view.status !== "resolved") return no("the card does not show where it goes");
  if (view.flags.length > 0) return no(view.flags[0].text);
  if (view.needsConfirm || view.needsReview || view.extras.length > 0) return no(view.review[0] ?? "the full request must be read");
  if (view.keys.length === 0) return no("it names no destination");
  const destinationId = k.knownDestinationId([...view.keys].toSorted().join("\n"), ctx.salt);
  return { ok: true, app: tool.app.slug, tool: toolName, destinationId, exact: `${toolName} → ${view.summary}`, summary: view.sendTitle, label: view.summary };
}

/** Whether the rule answers the call now: `{ ok: true }` or `{ ok: false, reason }` (qualifyDestination again, then the same app, tool and destination). */
export function matchDestination(k, rule, toolName, input, ctx) {
  const now = qualifyDestination(k, toolName, input, ctx);
  if (!now.ok) return now;
  const match = rule.match ?? {};
  if (match.tool !== now.tool || snake(match.app) !== snake(now.app)) return { ok: false, reason: "another tool" };
  if (match.destinationId !== now.destinationId) return { ok: false, reason: "another destination" };
  return { ok: true };
}
