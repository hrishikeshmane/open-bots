import * as Schema from "effect/Schema";

import { findSecretKinds } from "../secrets/index.ts";
import type { BotSpec } from "./botSpec.ts";

export interface SecretFinding {
  readonly path: string;
  readonly kind: string;
}

/** Walks every string in a spec and reports values that look like credentials (secrets/: a shared BotSpec must never contain one). */
export function findSecrets(value: unknown, path = "$"): ReadonlyArray<SecretFinding> {
  if (typeof value === "string") {
    return findSecretKinds(value).map((kind) => ({ path, kind }));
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

export class SharedSpecContainsSecretsError extends Schema.TaggedError<SharedSpecContainsSecretsError>()("SharedSpecContainsSecretsError", {
  findings: Schema.Array(Schema.Struct({ path: Schema.String, kind: Schema.String })),
}) {
  override get message(): string {
    return `refusing to share a Bot spec that contains secrets: ${this.findings.map((f) => `${f.kind} at ${f.path}`).join(", ")}`;
  }
}

/**
 * The JSON a user may share (export, template, marketplace later). BotSpec is
 * portable by construction; this adds a guard against pasted credentials.
 */
export function toShareableSpec(spec: BotSpec): string {
  const findings = findSecrets(spec);
  if (findings.length > 0) throw new SharedSpecContainsSecretsError({ findings });
  return `${JSON.stringify(spec, null, 2)}\n`;
}
