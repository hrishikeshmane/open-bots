/**
 * Every credential-shaped pattern OpenBots knows, in ONE place (research 28 §5 item 6). Whatever
 * masks, redacts or refuses a secret uses these rules: a channel reply's mask (channels/render.ts),
 * a shared Bot's check (domain/share.ts), the Slack and Telegram token checks and log redaction in
 * the launcher (channels/slack.mjs, telegram.mjs, gateway.mjs, config.mjs, logRedact.mjs, through
 * kit.mjs `bot-kit/secrets`). scripts/check-secret-patterns.mjs fails `npm run check` when a
 * credential regex appears anywhere else.
 *
 * The vendor token shapes follow T3 Tots' `SECRET_KEYS` (MIT, github.com/Deepusleepy/t3-tots
 * scripts/scan-private.py: sk-/sk_live/whsec_/ghp_/github_pat_/xox*\/xapp-/npm_/glpat-/AKIA/AIza/PEM,
 * Slack and Discord webhooks, JWTs, `api_key|token|secret|password = …`), merged with the shapes
 * OpenBots already caught (Google OAuth, Hugging Face, AWS secrets, env lines) and its own: the
 * Telegram bot token, the usual secret files' paths and OpenBots' state paths.
 */

/** `token`: a credential itself. `assignment`: a credential after its name. `path`: where secrets live. */
export type SecretRuleKind = "token" | "assignment" | "path";

export interface SecretRule {
  readonly id: string;
  /** What a finding calls it ("GitHub token"): a shared Bot's check. */
  readonly name: string;
  /** What a mask says instead ("a GitHub token" → `[hidden: a GitHub token]`). */
  readonly label: string;
  readonly kind: SecretRuleKind;
  /** The pattern; use it through `matcher` (a fresh global copy), never its own state. */
  readonly pattern: RegExp;
}

const SECRET_FILES = String.raw`\.ssh|\.aws|\.gnupg|\.config\/gh|\.netrc|\.git-credentials|\.claude\/\.credentials\.json|\.docker\/config\.json|\.kube\/config`;
// OpenBots' own state (prod ~/.openbots, dev ~/opne-bots-dev): tokens, keys, sessions, the server's
// home. Not projects/ or rooms/ (Bot folders, whose files a reply may name on purpose).
// t3-copy-ok: folder names in a pattern, never shown
const STATE_DIRS = String.raw`channels|control|notifications|executor|bots-state|secrets|run|logs|home|t3|t3home|runtime|tools|compat|bot-tmp|codex-bots-tmp`;

/** In order: a PEM block first (it holds other shapes), the generic `name = value` rules last. */
export const SECRET_RULES: ReadonlyArray<SecretRule> = Object.freeze([
  { id: "private-key", name: "private key", label: "a private key", kind: "token", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/u },
  { id: "anthropic", name: "Anthropic key", label: "an API key", kind: "token", pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}/u },
  { id: "openai", name: "OpenAI key", label: "an API key", kind: "token", pattern: /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{16,}/u },
  { id: "stripe", name: "Stripe key", label: "an API key", kind: "token", pattern: /\b(?:sk|rk)_[a-z]+_[A-Za-z0-9_]{16,}/u },
  { id: "webhook-secret", name: "webhook signing secret", label: "a webhook secret", kind: "token", pattern: /\bwhsec_[A-Za-z0-9+/=_-]{20,}/u },
  { id: "github", name: "GitHub token", label: "a GitHub token", kind: "token", pattern: /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/u },
  { id: "gitlab", name: "GitLab token", label: "a GitLab token", kind: "token", pattern: /\bglpat-[A-Za-z0-9_-]{20,}/u },
  { id: "slack", name: "Slack token", label: "a Slack token", kind: "token", pattern: /\bxox[abeoprs]-[A-Za-z0-9-]{8,}/u },
  { id: "slack-refresh", name: "Slack token", label: "a Slack token", kind: "token", pattern: /\bxoxe\.[A-Za-z0-9.-]{8,}/u },
  { id: "slack-app", name: "Slack app token", label: "a Slack token", kind: "token", pattern: /\bxapp-[A-Za-z0-9-]{8,}/u },
  { id: "slack-webhook", name: "Slack webhook", label: "a webhook address", kind: "token", pattern: /\bhooks\.slack\.com\/services\/[A-Za-z0-9_/-]{16,}/u },
  { id: "discord-webhook", name: "Discord webhook", label: "a webhook address", kind: "token", pattern: /\b(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+/u },
  { id: "aws", name: "AWS access key", label: "an AWS key", kind: "token", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/u },
  { id: "aws-secret", name: "AWS secret key", label: "an AWS key", kind: "token", pattern: /aws_secret_access_key\s*[=:]\s*["']?[A-Za-z0-9/+=]{40}/iu },
  { id: "google-oauth", name: "Google OAuth token", label: "a Google token", kind: "token", pattern: /\bya29\.[0-9A-Za-z_-]{20,}/u },
  { id: "google-refresh", name: "Google refresh token", label: "a Google token", kind: "token", pattern: /(?<![A-Za-z0-9])1\/\/0[0-9A-Za-z_-]{20,}/u },
  { id: "google-key", name: "Google API key", label: "an API key", kind: "token", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/u },
  { id: "npm", name: "npm token", label: "an npm token", kind: "token", pattern: /\bnpm_[A-Za-z0-9]{30,}/u },
  { id: "hugging-face", name: "Hugging Face token", label: "an API key", kind: "token", pattern: /\bhf_[A-Za-z0-9]{30,}/u },
  { id: "jwt", name: "JSON Web Token", label: "a sign-in token", kind: "token", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/u },
  // A Telegram bot token, `<bot id>:<secret>` (BotFather's shape).
  { id: "telegram", name: "Telegram bot token", label: "a Telegram token", kind: "token", pattern: /(?<![\w-])\d{5,15}:[A-Za-z0-9_-]{30,64}(?![\w-])/u },
  { id: "bearer", name: "bearer token", label: "a bearer token", kind: "token", pattern: /\b[Bb]earer\s+[A-Za-z0-9._~+/=-]{16,}/u },
  // `API_KEY=…`, `export GH_TOKEN=…`: a value, not a placeholder (`<…>`, `${…}`, `…`).
  { id: "env-line", name: "credential in an env line", label: "a credential", kind: "assignment", pattern: /^[ \t]*(?:export\s+)?[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD)[A-Z0-9_]*\s*=\s*["']?(?![<$…{[])[^\s"'$<>{}.…]{8,}["']?/mu },
  // `api_key: …`, `password = …`, `"token": "…"`: eight or more characters, not a placeholder or a mask.
  { id: "key-value", name: "credential after its name", label: "a credential", kind: "assignment", pattern: /\b(?:api[_-]?key|access[_-]?token|token|secret|password|passwd)["']?\s*[:=]\s*["']?(?![<$…{[])[^\s"'<>,;&)\]}]{8,}/iu },
  { id: "secret-file", name: "secret file's path", label: "a secret file's path", kind: "path", pattern: new RegExp(String.raw`(?:~|\/(?:home|Users|root)\/[^\s/]+)\/(?:${SECRET_FILES})[^\s)\]]*`, "u") },
  { id: "state-path", name: "OpenBots state path", label: "an OpenBots state path", kind: "path", pattern: new RegExp(String.raw`(?:~|(?:\/local)?\/(?:home|Users)\/[^\s/]+|\/root)\/(?:\.openbots|opne-bots-dev)\/(?:${STATE_DIRS})(?:\/[^\s)\]]*)?`, "u") },
] satisfies ReadonlyArray<SecretRule>);

/** A fresh global copy of a rule's pattern (no shared `lastIndex`). */
export const matcher = (rule: SecretRule): RegExp => new RegExp(rule.pattern.source, rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`);

const ofKinds = (kinds: ReadonlyArray<SecretRuleKind>) => SECRET_RULES.filter((rule) => kinds.includes(rule.kind));

/** Every rule's match replaced by `replace(rule)`, in order, and how many there were. */
function replaceAll(text: string, rules: ReadonlyArray<SecretRule>, replace: (rule: SecretRule) => string): { readonly text: string; readonly count: number } {
  let count = 0;
  let out = text;
  for (const rule of rules) {
    out = out.replace(matcher(rule), () => {
      count += 1;
      return replace(rule);
    });
  }
  return { text: out, count };
}

/**
 * Credential-shaped text masked before anything reaches a channel (a reply that quotes a token, a
 * key or a secret file's path must not land in a third party's workspace): each becomes
 * `[hidden: <label>]`. `masked`: how many.
 */
export function maskSecrets(text: string): { readonly text: string; readonly masked: number } {
  const { text: out, count } = replaceAll(text, SECRET_RULES, (rule) => `[hidden: ${rule.label}]`);
  return { text: out, masked: count };
}

/**
 * Credentials only (tokens and `name = value`), masked as `maskSecrets` does; paths stay: an
 * approval card's target (research 29 #11), where `cat ~/.ssh/id_rsa` must read as it is.
 */
export function maskCredentials(text: string): { readonly text: string; readonly masked: number } {
  const { text: out, count } = replaceAll(text, ofKinds(["token", "assignment"]), (rule) => `[hidden: ${rule.label}]`);
  return { text: out, masked: count };
}

/** Every credential (tokens and `name = value`; not paths) replaced by `replacement`: logs, errors, status lines. */
export function redactSecrets(text: string, replacement = "[redacted]"): string {
  return replaceAll(String(text ?? ""), ofKinds(["token", "assignment"]), () => replacement).text;
}

/** The names of the credentials in `text` (tokens and `name = value`, each name once): a shared Bot's check. */
export function findSecretKinds(text: string): ReadonlyArray<string> {
  const names: Array<string> = [];
  for (const rule of ofKinds(["token", "assignment"])) {
    if (matcher(rule).test(text) && !names.includes(rule.name)) names.push(rule.name);
  }
  return names;
}

// The launcher's token checks (channels/): a whole value of the right shape, and its redaction in
// logs, keeping only what identifies it (the kind, the bot id).

/** A Slack bot token, whole. */
export const SLACK_BOT_TOKEN = /^xoxb-[A-Za-z0-9-]{8,250}$/u;
/** A Slack app-level token, whole. */
export const SLACK_APP_TOKEN = /^xapp-[A-Za-z0-9-]{8,250}$/u;
/** A Telegram bot token as BotFather hands it out: `<bot id>:<35 characters>`, whole. */
export const TELEGRAM_BOT_TOKEN = /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/u;

/** `xoxb` | `xapp` | `xoxp` for a Slack token, else null (a fingerprint's kind). */
export const slackTokenKind = (token: string): string | null => /^(xoxb|xapp|xoxp)-/u.exec(token)?.[1] ?? null;

/** A Telegram token's bot id (`123456789` of `123456789:AA…`), else null (a fingerprint). */
export const telegramBotId = (token: string): string | null => /^(\d{5,15}):/u.exec(token)?.[1] ?? null;

/** Every Slack token (xoxb-, xoxp-, xoxa-, xoxe-…, xapp-) in `text` as `xoxb-[redacted]`. */
export const redactSlackTokens = (text: unknown): string =>
  String(text ?? "").replace(/\b(?:xox[a-z]|xapp)-[A-Za-z0-9-]+/gu, (token) => `${token.slice(0, token.indexOf("-") + 1)}[redacted]`);

/** Every Telegram bot token in `text` (a URL's `/bot<token>/`, an error) as `<bot id>:[redacted]`. */
export const redactTelegramTokens = (text: unknown): string => String(text ?? "").replace(/(\d{5,15}):[A-Za-z0-9_-]{30,64}/gu, (_all, id: string) => `${id}:[redacted]`);

/** A Bearer header's value in `text` as `Bearer [redacted]` (8 or more characters: a log line). */
export const redactBearer = (text: unknown): string => String(text ?? "").replace(/(\bBearer\s+)[A-Za-z0-9._~+/=-]{8,}/gu, "$1[redacted]");

/**
 * A setting that should never hold a credential looks like one: any Slack token prefix, a Bearer
 * header, a Telegram token, or a long opaque value (40+ token characters and nothing else).
 */
export const looksLikeCredential = (text: string): boolean =>
  /\b(?:xox[a-z]|xapp)-|\bBearer\s|^[A-Za-z0-9_-]{40,}$|\d{5,15}:[A-Za-z0-9_-]{30,}/u.test(text) || findSecretKinds(text).length > 0;
