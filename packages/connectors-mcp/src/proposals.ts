/**
 * Unattended mode: every non-read call becomes a proposal instead of running. The agent gets a
 * structured `proposal` result it can summarize; the app can collect proposals from the optional
 * JSONL sink into a digest for the user. Proposals expire (to deny) after a TTL.
 *
 * Approving a proposal is out of scope for the adapter: the app replays it in an interactive turn,
 * where the CLI asks as usual.
 */
import { randomBytes } from "node:crypto";
import { appendFileSync, closeSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { openAppendOnly } from "./audit.ts";
import type { JsonObject, ToolClass } from "./types.ts";

export interface Proposal {
  readonly status: "proposal";
  readonly proposalId: string;
  readonly bot: string;
  readonly tool: string;
  readonly app: string;
  readonly appTool: string;
  readonly class: ToolClass;
  readonly input: JsonObject;
  readonly inputHash: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly message: string;
}

export interface ProposalSink {
  write(proposal: Proposal): void;
}

export class MemoryProposalSink implements ProposalSink {
  readonly proposals: Proposal[] = [];
  write(proposal: Proposal): void {
    this.proposals.push(proposal);
  }
}

/** JSONL file, mode 0600. It holds full inputs (email bodies…), so keep it outside Bot folders. */
export class FileProposalSink implements ProposalSink {
  readonly #fd: number;
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.#fd = openAppendOnly(path);
  }
  write(proposal: Proposal): void {
    appendFileSync(this.#fd, `${JSON.stringify(proposal)}\n`);
  }
  close(): void {
    closeSync(this.#fd);
  }
}

export const DEFAULT_PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;

export const makeProposal = (fields: {
  bot: string;
  tool: string;
  app: string;
  appTool: string;
  class: ToolClass;
  input: JsonObject;
  inputHash: string;
  now: Date;
  ttlMs: number;
}): Proposal => ({
  status: "proposal",
  proposalId: `prop_${randomBytes(9).toString("base64url")}`,
  bot: fields.bot,
  tool: fields.tool,
  app: fields.app,
  appTool: fields.appTool,
  class: fields.class,
  input: fields.input,
  inputHash: fields.inputHash,
  createdAt: fields.now.toISOString(),
  expiresAt: new Date(fields.now.getTime() + fields.ttlMs).toISOString(),
  message:
    `Unattended run: this ${fields.class} action was NOT performed. It was saved as a proposal for the ` +
    `user to review. Do not retry it or look for another way to do it; mention it in your summary.`,
});
