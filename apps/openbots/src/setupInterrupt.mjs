// Ctrl-C during `openbots setup`, from the launcher's first moment. The launcher's entry imports
// this before anything else, so a setup's handler is set while the rest of the launcher is still
// loading (about 0.2 s), and while a downloaded copy installs itself and hands over to the installed
// one: without it, a Ctrl-C there ended the process with a bare "^C" and no words. Setup's own
// handler (setup.mjs runSetup) takes over from this one and says the same line. No imports: it must
// be ready before any other module is read.

/** What setup says when Ctrl-C stops it: every step checks before it changes anything, so the same command carries on. */
export const SETUP_STOPPED = "Setup stopped. Run the same command again to carry on.";

/**
 * What setup says when Ctrl-C stops it: SETUP_STOPPED, or, when OpenBots is running at that moment
 * (setup started it, or it already was), that it keeps running, what the same command finishes and
 * how to stop it. `cli`: how this install spells the command (`openbots`, `npm run openbots --`).
 */
export const setupStoppedLine = ({ running = false, cli = "openbots" } = {}) =>
  running ? `Setup stopped; OpenBots keeps running. Run the same command again to finish setting it up, or \`${cli} stop\` to stop it.` : SETUP_STOPPED;

/** The first word of the command line that isn't an option: the command, for `openbots setup …`. */
export const firstWord = (argv) => argv.find((arg) => !arg.startsWith("-"));

const early = () => {
  process.stdout.write(`${SETUP_STOPPED}\n`);
  process.exit(130);
};

/** From now, a Ctrl-C says SETUP_STOPPED and exits 130 (until `releaseSetupInterrupt`). */
export function holdSetupInterrupt() {
  if (!process.listeners("SIGINT").includes(early)) process.on("SIGINT", early);
}

/** Whether the launcher's first handler still has Ctrl-C. */
export const setupInterruptHeld = () => process.listeners("SIGINT").includes(early);

/** The next owner of Ctrl-C has it (setup's own handler), or the command isn't setup after all. */
export function releaseSetupInterrupt() {
  process.off("SIGINT", early);
}

/**
 * Two turns of the event loop, so a Ctrl-C that came during a synchronous step (unpacking the
 * server, the sandbox trials, a copy installing itself) is handled now: Node runs a signal's
 * handler only from the loop, and awaits on finished work never return to it (a walk started the
 * server after a Ctrl-C).
 */
export const letSignalsIn = async () => {
  for (let turn = 0; turn < 2; turn += 1) await new Promise((resolve) => setImmediate(resolve));
};

/**
 * The exit of a copy setup handed over to (spawnSync's result): its own, or, when a Ctrl-C ended it
 * before its handler was set (Node's first few milliseconds), the line it would have said and 130.
 */
export function handedExit(result, write = (text) => process.stdout.write(text)) {
  if (result.status === null && result.signal === "SIGINT") {
    write(`${SETUP_STOPPED}\n`);
    return 130;
  }
  return result.status ?? 1;
}

/**
 * npx's (or a download's) copy installs itself, then hands the command to the installed copy:
 * `install()` (synchronous work), `failed(error)` says its failure, `handOver(installed)` (spawnSync's
 * result). A Ctrl-C while it installed stops here with setup's line: the copy whole (or its staging
 * removed by its own failure), and a failure its trial run died of is that stop, not "the installed
 * launcher does not run". Then the installed copy has Ctrl-C (it says the line); this one waits:
 * its handler, still set, keeps it from dying of the signal and never runs (spawnSync holds the
 * loop, and the exit follows at once). Returns the exit code.
 */
export async function installAndHandOver({ install, failed, handOver, write }) {
  let installed;
  try {
    installed = await install();
  } catch (error) {
    await letSignalsIn();
    return failed(error);
  }
  await letSignalsIn();
  return handedExit(handOver(installed), write);
}

if (firstWord(process.argv.slice(2)) === "setup") holdSetupInterrupt();
