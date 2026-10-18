import type { BotSpec } from "./botSpec.ts";

/** Patterns that look like credentials. A shared BotSpec must never contain one. */
const SECRET_PATTERNS: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }> = [
  { name: "Anthropic key", pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}/ },
  { name: "OpenAI key", pattern: /\bsk-(proj-)?[A-Za-z0-9]{20,}/ },
  { name: "GitHub token", pattern: /\b(ghp|gho|ghs|ghu|ghr|github_pat)_[A-Za-z0-9_]{20,}/ },
  { name: "GitLab token", pattern: /\bglpat-[A-Za-z0-9_-]{20,}/ },
  { name: "Slack token", pattern: /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/ },
  { name: "Slack app token", pattern: /\bxapp-\d-[A-Za-z0-9-]{10,}/ },
  { name: "Slack webhook", pattern: /hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{8,}/ },
  { name: "AWS access key", pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "AWS secret key", pattern: /aws_secret_access_key\s*[=:]\s*["']?[A-Za-z0-9/+=]{40}/i },
  { name: "Google OAuth token", pattern: /\bya29\.[0-9A-Za-z_-]{20,}/ },
  { name: "Google refresh token", pattern: /(?:^|[^A-Za-z0-9])1\/\/0[0-9A-Za-z_-]{20,}/ },
  { name: "Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "Stripe key", pattern: /\b(sk|rk)_live_[0-9A-Za-z]{16,}/ },
  { name: "npm token", pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { name: "Hugging Face token", pattern: /\bhf_[A-Za-z0-9]{30,}/ },
  { name: "JSON Web Token", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: "private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  // `API_KEY=…`, `export GH_TOKEN=…`: a value, not a placeholder (`<…>`, `${…}`, `…`).
  {
    name: "credential in an env line",
    pattern: /(?:^|\n)\s*(?:export\s+)?[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD)[A-Z0-9_]*\s*=\s*["']?[^\s"'$<>{}.…]{8,}/,
  },
];

export interface SecretFinding {
  readonly path: string;
  readonly kind: string;
}

/** Walks every string in a spec and reports values that look like secrets. */
export function findSecrets(value: unknown, path = "$"): ReadonlyArray<SecretFinding> {
  if (typeof value === "string") {
    return SECRET_PATTERNS.filter(({ pattern }) => pattern.test(value)).map(({ name }) => ({ path, kind: name }));
  }
  if (Array.isArray(value)) return value.flatMap((item, index) => findSecrets(item, `${path}[${index}]`));
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => findSecrets(item, `${path}.${key}`));
  }
  return [];
}

/**
 * Personal data that may not belong in something shared: warnings, never blockers (a support
 * address in a persona can be intended). Placeholder domains (example.com…) are ignored.
 */
const PERSONAL_PATTERNS: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }> = [
  { name: "email address", pattern: /\b[A-Za-z0-9._%+-]+@(?!(?:[a-z0-9-]+\.)*example\.(?:com|org|net)\b)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/ },
  { name: "phone number", pattern: /(?:^|[^\w])\+?\d(?:[\s().-]*\d){8,14}(?![\w])/ },
  { name: "local file path", pattern: /(?:\/home\/|\/Users\/|\/local\/home\/|[A-Za-z]:\\Users\\)[A-Za-z0-9._-]+/ },
];

/** Walks every string and reports values that look like personal data (emails, phones, home paths). */
export function findPersonalData(value: unknown, path = "$"): ReadonlyArray<SecretFinding> {
  if (typeof value === "string") {
    return PERSONAL_PATTERNS.filter(({ pattern }) => pattern.test(value)).map(({ name }) => ({ path, kind: name }));
  }
  if (Array.isArray(value)) return value.flatMap((item, index) => findPersonalData(item, `${path}[${index}]`));
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => findPersonalData(item, `${path}.${key}`));
  }
  return [];
}

export class SharedSpecContainsSecretsError extends Error {
  readonly findings: ReadonlyArray<SecretFinding>;
  constructor(findings: ReadonlyArray<SecretFinding>) {
    super(`refusing to share a Bot spec that contains secrets: ${findings.map((f) => `${f.kind} at ${f.path}`).join(", ")}`);
    this.name = "SharedSpecContainsSecretsError";
    this.findings = findings;
  }
}

/**
 * The JSON a user may share (export, template, marketplace later). BotSpec is
 * portable by construction; this adds a guard against pasted credentials.
 */
export function toShareableSpec(spec: BotSpec): string {
  const findings = findSecrets(spec);
  if (findings.length > 0) throw new SharedSpecContainsSecretsError(findings);
  return `${JSON.stringify(spec, null, 2)}\n`;
}
