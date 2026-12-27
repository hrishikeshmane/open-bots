// Status words (research 28 §5 item 6, after T3 Tots' NO_TOKEN / T3_NOT_RUNNING / HASH_MISMATCH):
// every failure the owner can hit says ONE stable word and the one next step, never a stack
// (`--verbose` shows it). The CLI prints `[openbots] error: <what happened>` then
// `[openbots] <next step> (<WORD>)` on stderr (stdout stays empty, `--json` too); the control API
// adds `word` to every error body (a GuardError's own, else its HTTP status's).
//
// This table is the code's half of docs/guide/troubleshooting.md "Status words": the same words with
// the same next steps, in order. scripts/check-status-words.mjs (`npm run check`) fails when a word
// the code uses is missing here, when the guide's table differs, or when a CLI `die()` has no word.

/** Word → the one next step, as the owner reads it (no stack, no internals). */
export const STATUS_WORDS = Object.freeze({
  // The command line
  USAGE: "Run `openbots --help` for the commands and options.",
  BAD_SETTING: "Fix the setting the message names (a variable, config/host.env or a settings file), then run the command again.",
  NOT_ISOLATED: "OpenBots keeps its own state folder and ports: pick another folder (OPEN_BOTS_HOME) or port, never another install's.",
  WRONG_INSTALL: "That command is for the other kind of install (a release or the dev stack): see `openbots --help`.",
  NOT_CONFIRMED: "Nothing changed: pass the confirmation the message asks for.",
  // Running it
  SERVER_NOT_RUNNING: "Start OpenBots: `openbots start` (`openbots status` says what is up).",
  NOTHING_TO_RESTART: "Start it first: `openbots start`.",
  SERVER_UNHEALTHY: "Read `openbots logs`, then `openbots restart`.",
  SERVER_NOT_STOPPED: "Stop the process the message names (`kill -9 <pid>`; if it stays, restart the computer), then run the command again.",
  SERVER_COMMAND_FAILED: "Run the command again with `--verbose`, and read `openbots logs`.",
  DISK_FULL: "Free up some space on the disk the message names, then run the command again (`openbots status` says how much is left).",
  CHATS_TOO_NEW: "Nothing was changed. Start the newer OpenBots the message names; going back from there asks first and says what is lost.",
  CHATS_UNREADABLE: "Nothing was changed. Make the file the message names readable again (its owner and permissions, or a backup of it), or go back to the version before.",
  SETTINGS_SET_ASIDE: "OpenBots kept the cut file beside it (`<name>.cut-<time>`, named in the message; `openbots status` and Settings › Advanced › Diagnostics name it until it's gone) and started on its defaults: set your Bots up again in the app, copy back anything else you need from that file, then delete it.",
  SERVER_MISSING: "Run `openbots setup` (on the dev stack: `npm run setup`).",
  CACHE_NOT_PRIVATE: "Run the `chmod 700` the message names (or set OPEN_BOTS_CACHE_DIR to a folder of your own), then the command again.",
  WEB_APP_MISSING: "Run `openbots setup` again (in a checkout, `npm run build` first).",
  PORT_BUSY: "Stop the program the message names, or start on free ports (`--port`, `--web-port`, `--control-port`).",
  PORT_UNCHECKED: "Run `openbots restart`, then try again. If it says the same, open an issue with the message: it holds nothing private.",
  PORT_CONFLICT: "Drop the port flags: a running install keeps the ports it started on (`openbots status` shows them).",
  NOT_THIS_INSTALL: "Another program answers on this install's ports: stop it, or start OpenBots on other ports.",
  NO_TOKEN: "Start OpenBots once (`openbots start`): it writes the launcher's token. A script asks `openbots token` for one.",
  NO_SUCH_SESSION: "`openbots sessions` lists the paired browsers (`openbots devices` the phones).",
  // Installing, updating, the service
  SETUP_FAILED: "Read the message, fix what it names, then run setup again (`openbots setup`, or the command you started with).",
  NODE_TOO_OLD: "Install a newer Node (the install guide's \"Get Node\"), or use the README's one-line installer, which brings its own Node.",
  HASH_MISMATCH: "The file isn't the release you named: download it again and check its sha256.",
  BAD_MANIFEST: "This copy of OpenBots has no skills manifest (a checkout never has one): install from a release, or `npm run pack` and run `openbots skills install` from the unpacked tarball (`package/bin/openbots.mjs`).",
  UPDATE_FAILED: "This install is as it was: read the message, then run `openbots update` again.",
  SERVICE_FAILED: "Read `openbots logs --service`; `openbots start` runs OpenBots by hand meanwhile.",
  NO_SERVICE_MANAGER: "OpenBots runs until a reboot here: start it again with `openbots start` after one.",
  CLAUDE_INSTALL_FAILED: "Nothing was installed: check the network and try Connect Claude again, or install Claude Code yourself (OpenBots picks it up).",
  BROWSER_INSTALL_FAILED: "Nothing was installed: check the network, then press Install the browser again (or run `openbots tools install`).",
  TOOLS_MISSING: "Install bubblewrap and socat, or run `openbots tools install` (docs/guide/sandbox-without-root.md).",
  NEEDS_WSL_TWO: "Make this WSL distribution WSL 2 (in PowerShell: `wsl --set-version <name> 2`), then run the command again (docs/guide/windows.md).",
  EXECUTOR_NOT_SET_UP: "Run `openbots executor setup`.",
  EXECUTOR_FAILED: "Read the message, then `openbots executor status`.",
  SIGN_FAILED: "Check the key and ssh-keygen (OpenSSH 8.0 or newer), then run `openbots sign` again.",
  NOT_A_BOT_FILE: "Pass a Bot the app exported (a .openbots.json file), then run `openbots sign` again.",
  // Your phone
  TAILSCALE_PROBLEM: "Install Tailscale, log in, turn on MagicDNS and HTTPS, then `openbots url check` (docs/guide/remote-access.md).",
  REMOTE_OFF: "Turn the phone address on with `openbots url`.",
  LOCAL_ONLY: "Change this on your computer, not from a phone.",
  // Bots, cards and channels
  NO_SUCH_BOT: "`openbots status --bots` lists your Bots by name.",
  AMBIGUOUS_BOT: "More than one Bot matches: name it exactly (`openbots status --bots` lists them).",
  NO_SUCH_CARD: "`openbots status --bots` lists what is waiting; the card may be answered already.",
  NOT_KNOWN: "`openbots status --bots` lists what is still waiting: a card that is there was not answered.",
  NO_SUCH_ROUTINE: "`openbots routines` lists your Bots' routines with their ids.",
  AMBIGUOUS_CARD: "Name the card by its id (`openbots status --bots --json` lists them).",
  NEEDS_USER_APPROVAL: "Ask the owner about this card; only after their yes for it pass `--user-approved` (or answer it in the app).",
  REDIRECT_NOT_DELIVERED: "A card was declined while you were away but its note didn't reach the Bot: open the Bot's chat and tell it to skip that step.",
  CHANNEL_NOT_PAIRED: "Pair it in the app (Settings › Channels), then try again.",
  // The release check (scripts/scan-private.mjs)
  PRIVATE_WORDS_MISSING: "Put your private terms (names, logins, hosts) in <dev root>/config/private-words.txt, one per line.",
  PRIVATE_WORDS_FOUND: "Generalise or remove each private term the scan names, then run it again.",
  PRIVATE_WORDS_BAD_RULE: "Fix the /regex/flags line the scan names in your private-word list.",
  PRIVATE_SCAN_SKIP_REFUSED: "A release is always scanned: unset OPEN_BOTS_PRIVATE_SCAN and keep your private-word list in place.",
  PRIVATE_COMMITS_FOUND: "Set your GitHub noreply address with git config user.email, then make the commits the scan names again before you push.",
  PRIVATE_COMMITS_UNREADABLE: "Look at the commit the scan names with git cat-file commit, and make it again with git commit.",
  // The launcher API's answers (an error body's `word` when nothing more precise applies)
  BAD_REQUEST: "The request was malformed: update the app or the script that sent it.",
  FORBIDDEN: "That isn't allowed with this sign-in.",
  NOT_FOUND: "It isn't there any more: reload the app, or list it again.",
  CONFLICT: "Something else is changing it right now: try again in a moment.",
  CHANGED_ELSEWHERE: "It changed somewhere else: reload, then try again.",
  TOO_LARGE: "Send less: the message says the limit.",
  REFUSED: "Read the message: OpenBots doesn't accept that value.",
  RATE_LIMITED: "Wait a minute, then try again.",
  UPSTREAM_FAILED: "A service OpenBots needs didn't answer: check the network, then try again.",
  UNAVAILABLE: "That part of OpenBots isn't running: `openbots status` says why.",
  TIMEOUT: "It took too long: try again; `openbots logs` says more.",
  INTERNAL: "Something unexpected broke: run it again with `--verbose` and open an issue with what it prints.",
});

/** `word` when the table has it, else INTERNAL (a typo never prints an empty next step). */
export const knownWord = (word) => (typeof word === "string" && Object.hasOwn(STATUS_WORDS, word) ? word : "INTERNAL");

/** The next step for `word`. */
export const nextStep = (word) => STATUS_WORDS[knownWord(word)];

/** The line a person reads under what happened: the next step, then the word a script or a bug report goes by. */
export const stepLine = (word) => `[openbots] ${nextStep(word)} (${knownWord(word)})`;

/** An error carrying its status word (`error.word`), for a module whose caller prints it. */
export class StatusError extends Error {
  constructor(word, message) {
    super(message);
    this.name = "StatusError";
    this.word = knownWord(word);
  }
}

/** The word an error carries (`word`, or an UPPER_SNAKE `code` the table has), else `fallback`. */
export function wordOf(error, fallback) {
  for (const candidate of [error?.word, error?.code]) {
    if (typeof candidate === "string" && Object.hasOwn(STATUS_WORDS, candidate)) return candidate;
  }
  return knownWord(fallback);
}

/** Lowercase codes some routes already send (`local_only`, …) → their word. */
export const CODE_WORDS = Object.freeze({ local_only: "LOCAL_ONLY", not_paired: "CHANNEL_NOT_PAIRED", no_bot: "NO_SUCH_BOT" });
/** An HTTP status → the word for it. */
export const STATUS_HTTP = Object.freeze({ 400: "BAD_REQUEST", 401: "NO_TOKEN", 403: "FORBIDDEN", 404: "NOT_FOUND", 405: "BAD_REQUEST", 409: "CONFLICT", 412: "CHANGED_ELSEWHERE", 413: "TOO_LARGE", 422: "REFUSED", 429: "RATE_LIMITED", 502: "UPSTREAM_FAILED", 503: "UNAVAILABLE", 504: "TIMEOUT" });

/** The word for a launcher API error body: its own `word`, a known `code`, else its status's. */
export function httpWord(status, body) {
  if (typeof body?.word === "string" && Object.hasOwn(STATUS_WORDS, body.word)) return body.word;
  if (typeof body?.code === "string") {
    if (Object.hasOwn(STATUS_WORDS, body.code)) return body.code;
    if (Object.hasOwn(CODE_WORDS, body.code)) return CODE_WORDS[body.code];
  }
  return STATUS_HTTP[status] ?? "INTERNAL";
}

/**
 * The commands a text names: its `code` spans, each spelled as a release's `openbots …` (the dev
 * stack's `npm run openbots -- …` too), and any --option named outside them.
 */
const commandsNamed = (text) => [
  ...[...text.matchAll(/`([^`]+)`/gu)].map((match) => match[1].replace(/^npm run openbots -- /u, "openbots ")),
  ...[...text.replace(/`[^`]*`/gu, "").matchAll(/(?<![\w-])--[a-z][a-z-]*/gu)].map((match) => match[0]),
];

/**
 * Where a message's last clause starts: after its last ": " or "; ", or at a closing parenthetical
 * (" (…)" at its very end), counted only outside `code` and other parentheses. Both, last clause
 * first; an index is where the cut starts.
 */
function lastClauses(text) {
  let code = false;
  let depth = 0;
  let separator = null;
  let opened = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "`") code = !code;
    else if (code) continue;
    else if (char === "(") {
      if (depth === 0) opened = index;
      depth += 1;
    } else if (char === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && index > 0 && (char === ":" || char === ";") && text[index + 1] === " ") separator = index;
  }
  const clauses = [];
  if (separator !== null) clauses.push({ cut: separator, tail: text.slice(separator + 2) });
  if (opened !== null && opened > 0 && text[opened - 1] === " " && text.endsWith(")") && depth === 0) clauses.push({ cut: opened - 1, tail: text.slice(opened + 1, -1) });
  return clauses;
}

/** The first three words of a text, lower case: how a step that is said twice starts the same way. */
const opening = (text) => text.toLowerCase().match(/[a-z']+/gu)?.slice(0, 3).join(" ") ?? "";

/**
 * Whether `tail` (a message's last clause) only tells the step the word's line tells next: every
 * command and option it names is one that line names (and it names one), with no "then" (a sequence
 * says more than the one step) and no aside in parentheses of its own; or it names none and opens with
 * the step's own first words.
 */
function repeatsStep(tail, step) {
  const named = commandsNamed(tail);
  if (named.length === 0) return opening(tail).split(" ").length === 3 && opening(tail) === opening(step);
  const steps = new Set(commandsNamed(step));
  const words = tail.replace(/`[^`]*`/gu, "");
  return named.every((span) => steps.has(span)) && !/\bthen\b/u.test(words) && !/\([^)]*[a-z][^)]*\)/iu.test(words);
}

/**
 * A one-line message without the next step its word's line says anyway: "this install isn't
 * running; `openbots start` starts it" is "this install isn't running" above "Start OpenBots:
 * `openbots start` … (SERVER_NOT_RUNNING)". The message says what happened, the word line the step. A
 * clause that says something the step doesn't (another command, a "then", other words) stays.
 */
export function withoutRepeatedStep(text, word) {
  if (text.includes("\n")) return text;
  const step = STATUS_WORDS[knownWord(word)];
  for (const { cut, tail } of lastClauses(text)) {
    if (repeatsStep(tail, step)) return text.slice(0, cut).trimEnd();
  }
  return text;
}

/**
 * The two lines (and the JSON) a failing command prints. A long or multi-line message keeps its
 * first line unless `verbose` (no stack, no pages of a child's stderr). The message's own copy of
 * the word's next step is left out (withoutRepeatedStep): the step is said once, on the word's line.
 */
export function failureText(message, word, { verbose = false } = {}) {
  const known = knownWord(word);
  const raw = message instanceof Error ? (verbose && message.stack ? message.stack : message.message) : String(message ?? "");
  const text = withoutRepeatedStep(verbose ? raw : raw.split("\n").filter((line) => !/^\s+at\s/u.test(line)).join("\n").trim(), known);
  return { text, word: known, next: STATUS_WORDS[known], lines: `[openbots] error: ${text}\n${stepLine(known)}\n` };
}
