/**
 * The app's own setup, so a download opens to a Bot with no terminal: whether to run the launcher's
 * `setup` before pairing (setupPlan) and what its output says about each step (setupProgress). Pure:
 * main.mjs runs the commands.
 */

/**
 * What the packaged app does before it pairs: "install" (nothing installed in this state dir),
 * "upgrade" (this app carries a newer OpenBots than the installed one, so setup from the bundle
 * switches the install to it), or null. A dev build never sets up (the dev stack is the checkout's).
 */
export function setupPlan({ packaged, installed, bundled, newer }) {
  if (!packaged) return null;
  if (installed === null) return "install";
  return newer(bundled, installed) ? "upgrade" : null;
}

/**
 * What a person at the app can do about a failure, by the launcher's status word, said after its
 * message on the "couldn't start" page (whose one button is Try again). The terminal's next steps
 * (statusWords.mjs) name flags and commands; a window has none of those. A word not here: the message alone.
 */
export const DESKTOP_NEXT = Object.freeze({
  PORT_BUSY: "Close the program it names, then Try again.",
  PORT_UNCHECKED: "Try again. If it says the same, report it with this message: it holds nothing private.",
  DISK_FULL: "Free some space on this computer, then Try again.",
  UPSTREAM_FAILED: "Check that this computer is online, and its proxy settings if you use a proxy, then Try again.",
});

/** The install guide's terminal install (docs/guide/install.md), the other way in when the app can't download. */
export const TERMINAL_INSTALL = "curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh";

/**
 * After the step, the other way in, for a word whose cause a terminal can get around (its own
 * network and proxy settings): its sentence, and the command the page shows on a line of its own.
 */
export const DESKTOP_OTHER_WAY = Object.freeze({
  UPSTREAM_FAILED: Object.freeze({ text: "Or install OpenBots from a terminal instead:", command: TERMINAL_INSTALL }),
});

/** The failure page's words: the launcher's message, then what to do when the app knows it. */
export function failureDetail(message, word = null) {
  const next = word ? (DESKTOP_NEXT[word] ?? null) : null;
  if (next === null) return message;
  const step = [next, DESKTOP_OTHER_WAY[word]?.text].filter(Boolean).join(" ");
  const text = String(message ?? "").trim();
  return text === "" ? step : `${/[.!?]$/u.test(text) ? text : `${text}.`} ${step}`;
}

/** The command the failure page shows under its words (the other way in), or null. */
export const failureCommand = (word = null) => (word ? (DESKTOP_OTHER_WAY[word]?.command ?? null) : null);

/** A pairing that failed for one of these words needs setup again (a removed server or web app). */
export const REPAIR_WORDS = Object.freeze(new Set(["SERVER_MISSING", "WEB_APP_MISSING"]));

/**
 * `setup` as the app runs it: no questions, no phone URL, no link printed, and no always-on service
 * yet: `--service-later` installs none and, unlike `--no-service`, keeps no "no" for the person
 * (they decided nothing), so Settings › Computer reads Off with its switch, and a later
 * `openbots setup` installs it by default (D64). Not installed by the app itself until a service on
 * the app's own binary has run on a real Mac and a real Linux desktop (docs/dev/release.md).
 */
export const SETUP_ARGS = Object.freeze(["setup", "--yes", "--service-later", "--url", "none", "--quiet"]);

/**
 * The chat server archive this app carries (`<resources>/server/<name>`, put there by
 * scripts/dist.mjs), or null: a build without one downloads it. `name` is the archive the bundled
 * launcher pins for this computer (serverFetch.mjs archiveName); the launcher checks the file
 * against that pin's sha256 before anything unpacks it, so a wrong file here installs nothing.
 */
export function bundledServerArchive({ resourcesPath, name, exists }) {
  if (!resourcesPath || !name) return null;
  const file = `${resourcesPath}/server/${name}`;
  return exists(file) ? file : null;
}

/** SETUP_ARGS, with the bundled chat server (`--server-archive`) when the app carries one: a first run then downloads nothing. */
export const setupArgs = ({ serverArchive = null } = {}) => [...SETUP_ARGS, ...(serverArchive ? ["--server-archive", serverArchive] : [])];

/** SETUP_STEPS as the progress screen shows them: the server step says what really happens. */
export const setupSteps = ({ serverBundled = false } = {}) => SETUP_STEPS.map((step) => (step.id === "server" && serverBundled ? { ...step, title: "Unpacking the server" } : step));

/**
 * The steps the progress screen shows, each with the labels of setup's own lines (setup.mjs
 * `ok`/`warn`/`skip`: two spaces, a mark, the label padded to 15) that belong to it. The last
 * label ends the step.
 */
export const SETUP_STEPS = Object.freeze([
  { id: "install", title: "Installing OpenBots", labels: ["This computer", "Ports", "Command", "Installed"] },
  { id: "server", title: "Downloading the server", labels: ["Server"] },
  { id: "sandbox", title: "Checking the sandbox", labels: ["Sandbox", "Bots' commands", "Secrets"] },
  { id: "claude", title: "Finding Claude Code", labels: ["Bots set up", "Claude Code"] },
  { id: "apps", title: "Getting apps ready", labels: ["Apps", "Running"] },
]);

const LINE = /^ {2}([✓!-]) (.{15}) ?(.*)$/u;

/**
 * Each step's state from setup's output so far: `{ id, title, state, detail }`, state pending |
 * active | done | warn. A step is over once its last label or a later step's line shows; the
 * first one that isn't is active (`finished`, a setup that succeeded: none is). A `!` line, or a
 * Claude Code that isn't found or signed in (`-`), makes its step warn with that line as the detail.
 */
export function setupProgress(lines, { finished = false, serverBundled = false } = {}) {
  const seen = new Set();
  const ended = new Set();
  const warnings = new Map();
  for (const line of lines) {
    const match = LINE.exec(line);
    if (!match) continue;
    const label = match[2].trim();
    const index = SETUP_STEPS.findIndex((each) => each.labels.includes(label));
    if (index === -1) continue;
    seen.add(index);
    if (SETUP_STEPS[index].labels.at(-1) === label) ended.add(index);
    const warns = match[1] === "!" || (label === "Claude Code" && match[1] === "-");
    if (warns && !warnings.has(index)) warnings.set(index, `${label}: ${match[3]}`);
  }
  const over = (index) => finished || ended.has(index) || [...seen].some((later) => later > index);
  const active = SETUP_STEPS.findIndex((_, index) => !over(index));
  return setupSteps({ serverBundled }).map((step, index) => ({
    id: step.id,
    title: step.title,
    state: warnings.has(index) ? "warn" : over(index) ? "done" : index === active ? "active" : "pending",
    detail: warnings.get(index) ?? null,
  }));
}
