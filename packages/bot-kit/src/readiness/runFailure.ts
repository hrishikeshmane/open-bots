/**
 * A failed Bot run that a readiness blocker explains (QA-045, R3-013). Pure and import-free on
 * purpose: the chat feed and the roster use it, and they must not pull in the control client
 * (the adapter's tests compile the feed). `botRunBlocker` (readiness/index.ts) finds the blocker;
 * `trackBlockerSince` remembers when readiness first reported it.
 */
/** What the UI's fix-it button does. */
export type ReadinessAction = "connect" | "pair-control" | "ensure-bots" | "refresh-bots" | "sign-in-again" | "ensure-codex-bots" | "refresh-codex-bots" | "sandbox" | "mcp" | "create-bot" | "connect-apps" | "notifications";

/** Why Bot sessions can't start right now, in the words a failed run should use. */
export interface RunBlocker {
  /** The readiness check that blocks ("sandbox", "bots-instance", "bots-login", "mcp"…). */
  readonly checkId: string;
  /** For the error card's title: "Bash sandbox unavailable". */
  readonly title: string;
  /** What stands under the title, without saying it again: "Not logged in. See Settings › Models and usage." */
  readonly message: string;
  /** The sentence where no title stands beside it (a toast, the roster's line): "Bots login: Not logged in. See …". Absent: `message` says it all. */
  readonly alone?: string;
  /**
   * For the card's Details: the launcher's status word and next step for it, as `openbots status`
   * and the troubleshooting guide say them ("Install bubblewrap and socat, … (TOOLS_MISSING)"), or
   * null / absent.
   */
  readonly details?: string | null;
  readonly action: ReadinessAction | null;
  /**
   * When readiness first reported this blocker (ISO), as this browser saw it; null when not
   * known, and then no failure is explained (R3-013: history never rewrites itself).
   */
  readonly since: string | null;
}

/** A check as a blocker's words: under its title (which its summary may start with, and must not say twice), and alone. */
export function blockerWords(check: { readonly title: string; readonly summary: string }, see: string): Pick<RunBlocker, "message" | "alone"> {
  const summary = check.summary.trim().replace(/[.\s]+$/u, "");
  if (!summary.startsWith(`${check.title} `)) return { message: `${summary}. ${see}`, alone: `${check.title}: ${summary}. ${see}` };
  const rest = summary.slice(check.title.length + 1);
  return { message: `${rest.charAt(0).toUpperCase()}${rest.slice(1)}. ${see}`, alone: `${summary}. ${see}` };
}

/** Failure classes a blocker never explains: they name their own cause. */
const OWN_CAUSE = new Set(["usage_limit", "validation_error"]);

/**
 * How T3 reports a Bot session that couldn't start for lack of a login. Claude refuses to start
 * without the required sandbox too, and T3 words that the same way ("Claude could not
 * authenticate… run `claude auth login`", ClaudeHome.ts), so it is the sandbox's signature too.
 */
const AUTH_FAILURE = /could not authenticate|auth(?:entication)? (?:login|failed|required|error)|not (?:logged|signed) in|log ?in (?:required|again)|unauthori[sz]ed|\b401\b|invalid (?:api key|credentials?)/iu;

/**
 * The pinned server's own sentence for a turn its provider could not start (T3 0.1.15
 * provider-core `failure.ts`, ProviderAdapterTurnStartError): what a claude-bots turn reads when
 * Claude refuses to start without its required sandbox. Claude's reason ("Sandbox required but
 * unavailable …") stays in the server log (H7). It names no cause, so it is the sandbox's only
 * while readiness says the sandbox isn't ready.
 */
const START_FAILED = /^The provider could not start this turn\b/u;

/** What a failure caused by each blocker looks like; a failure that doesn't match keeps its text. */
const SIGNATURES: Readonly<Record<string, RegExp>> = {
  sandbox: new RegExp(`${AUTH_FAILURE.source}|sandbox|bubblewrap|\\bbwrap\\b|\\bsocat\\b|${START_FAILED.source}`, "iu"),
  "bots-login": AUTH_FAILURE,
  "bots-instance": /provider instance|instance (?:not found|is not|isn't)|unknown provider|no such provider|not configured/iu,
  mcp: /\bmcp\b/iu,
};

/** The failure reads like what the blocker causes. */
export function matchesBlocker(checkId: string, message: string | null | undefined): boolean {
  const signature = SIGNATURES[checkId];
  return signature !== undefined && typeof message === "string" && signature.test(message);
}

const epoch = (iso: string | null | undefined) => {
  const at = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(at) ? at : null;
};

/**
 * The blocker that explains a failed run, or null to show T3's own message (QA-045, R3-013): a
 * run on the bots instance (the blockers are that instance's), failed while the blocker stood
 * (at or after its `since`), with the blocker's signature (the sandbox: T3's login-failure
 * wording); never a usage limit or an invalid request. Anything else, older failures included,
 * keeps its own text.
 */
export function explainRunFailure(
  failure: {
    readonly instanceId: string | null;
    readonly failureClass?: string | null;
    /** T3's message for the failure. */
    readonly message: string | null;
    /** When it failed (ISO). */
    readonly at: string | null;
  },
  blocker: RunBlocker | null,
  botsInstanceId: string,
): RunBlocker | null {
  if (blocker === null || failure.instanceId !== botsInstanceId) return null;
  if (failure.failureClass && OWN_CAUSE.has(failure.failureClass)) return null;
  const since = epoch(blocker.since);
  const at = epoch(failure.at);
  // A little slack: the run may have failed moments before readiness noticed what stopped it.
  if (since === null || at === null || at < since - 60_000) return null;
  return matchesBlocker(blocker.checkId, failure.message) ? blocker : null;
}

/**
 * When readiness first reported each blocker (check id → ISO), kept across reloads by the caller.
 * A blocker reported now and not before starts at `nowIso`; one that resolved (neither blocked
 * nor unverified) is dropped; one only unverified for now (the launcher unreachable for a moment)
 * keeps its time. Returns the same object when nothing changed.
 */
export function trackBlockerSince(
  previous: Readonly<Record<string, string>>,
  report: { readonly blocked: ReadonlyArray<{ readonly id: string }>; readonly unverified: ReadonlyArray<{ readonly id: string }> },
  nowIso: string,
): Readonly<Record<string, string>> {
  const blocked = new Set(report.blocked.map((check) => check.id));
  const unverified = new Set(report.unverified.map((check) => check.id));
  const next: Record<string, string> = {};
  let changed = false;
  for (const [id, since] of Object.entries(previous)) {
    if (blocked.has(id) || unverified.has(id)) next[id] = since;
    else changed = true;
  }
  for (const id of blocked) {
    if (next[id] === undefined) {
      next[id] = nowIso;
      changed = true;
    }
  }
  return changed ? next : previous;
}
