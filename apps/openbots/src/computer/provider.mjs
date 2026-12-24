// The ComputerProvider seam (docs/hld/computer-use.md "The box"): what gives a Bot a browser.
// There is one, `local`: the headless shell in a bwrap box on this computer (box.mjs). `cdp-url`
// (a self-hosted browser on loopback), containers, microVMs and hosted providers are listed under
// computer-use.md "Later"; host.mjs only ever calls `open` and `close`.
import { assertSandboxed, chromeArgs, findBoxPid, findHeadlessShell, findPlaywright, findSandboxTools, killBox, loadPlaywright, seccompTrial, writeBox, writeManagedPrefs } from "./box.mjs";
import { createBrowserInstaller, librariesSentence, missingLibrariesLater } from "./browserInstall.mjs";
import { ensureComputerDirs } from "./paths.mjs";
import { lookAt } from "../ownProcess.mjs";

/** How long a readiness answer is kept. */
export const READINESS_TTL_MS = 30_000;

/** What readiness looks for: files only, nothing loaded (findPlaywright). */
export const READINESS_FINDERS = Object.freeze({ findSandboxTools, findHeadlessShell, findPlaywright });

/**
 * The first part a Bot's browser lacks on this computer, as the owner reads it (one sentence, then
 * the next step), or null when every part is there: the tools that keep it apart (bwrap, socat),
 * the browser (the headless shell), its driver (playwright-core in the server runtime).
 */
export function browserReadiness(paths, { playwright = null, finders = READINESS_FINDERS } = {}) {
  try {
    finders.findSandboxTools(paths);
  } catch {
    return { code: "no_sandbox_tools", message: "This computer can't keep a Bot's browser apart yet. Run `openbots tools install`, then try again." };
  }
  try {
    finders.findHeadlessShell(paths);
  } catch {
    return { code: "no_browser", message: "The browser isn't installed on this computer yet. Run `openbots tools install`, then try again." };
  }
  if (playwright === null) {
    try {
      finders.findPlaywright(paths);
    } catch {
      return { code: "no_driver", message: "The browser's driver is missing. Run `openbots setup` again, then try again." };
    }
  }
  return null;
}

/** The viewport every Bot's page has (frames and screenshots are at most this wide). */
export const VIEWPORT = Object.freeze({ width: 1280, height: 800 });

/**
 * The local provider. `open(botId, { launchTimeoutMs })` starts the Bot's box and resolves
 * `{ context, page, pid, trial }` after the seccomp trial; `close(botId)` closes the
 * browser (cookies flush) and kills the box's process group by its PID. The proxy is the host's:
 * it must listen on `proxy.sock` before `open`.
 */
export function createLocalProvider({ paths, playwright = null, trialWaitMs = 3000, now = () => Date.now(), makeInstaller = createBrowserInstaller, finders = undefined, libraries = missingLibrariesLater, log = () => {} } = {}) {
  let driver = playwright;
  let ready = { at: -Infinity, value: null };
  // "Install the browser" (browserInstall.mjs): once it is in place, readiness is read again at once.
  const installer = makeInstaller({ paths, log, onReady: () => void (ready = { at: -Infinity, value: null }) });
  /** The seccomp trial passed once this launcher run (it is still checked on every launch). */
  let trialPassed = false;
  /** botId -> what `open` resolved, until `close`. */
  const open = new Map();
  return {
    kind: "local",
    /**
     * Whether a browser could start here, without starting one (the parts \`open\` needs, in its
     * order): null, or \`{ code, message }\` for the first part missing, in words that say the next
     * step. Read again at most every 30 s (the status asks every 2 s while someone watches), and at
     * once after an install. \`no_browser\` carries the install's state (\`install\`: phase, bytes, failure).
     */
    readiness() {
      if (now() - ready.at >= READINESS_TTL_MS) ready = { at: now(), value: browserReadiness(paths, { playwright: driver, ...(finders ? { finders } : {}) }) };
      const value = ready.value;
      return value?.code === "no_browser" ? { ...value, install: installer.state() } : value;
    },
    /** Starts installing the browser (or joins the install running): its state. */
    installBrowser() {
      return installer.start();
    },
    get trialPassed() {
      return trialPassed;
    },
    async open(botId, { launchTimeoutMs = 5000 } = {}) {
      const cp = ensureComputerDirs(paths, botId);
      const tools = (finders?.findSandboxTools ?? findSandboxTools)(paths);
      const chrome = (finders?.findHeadlessShell ?? findHeadlessShell)(paths);
      driver ??= loadPlaywright(paths);
      writeBox({ cp, tools, chromeDir: chrome.dir });
      writeManagedPrefs(cp.profile);
      const args = chromeArgs();
      const options = {
        executablePath: cp.wrapper,
        headless: true,
        chromiumSandbox: true,
        env: {},
        timeout: launchTimeoutMs,
        viewport: VIEWPORT,
        args,
        acceptDownloads: false,
        // Playwright turns Chrome's popup blocker off by default; one tab per Bot wants it on.
        ignoreDefaultArgs: ["--disable-popup-blocking"],
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
      };
      assertSandboxed(args, options);
      let context;
      try {
        context = await driver.chromium.launchPersistentContext(cp.profile, options);
      } catch (error) {
        // A launch that hung or failed leaves no box behind.
        killBox(lookAt(findBoxPid(cp.profile)));
        // A fresh Ubuntu (WSL, a server image) lacks NSS or ALSA: say which libraries, and how to get them.
        const lacking = await libraries(chrome.executable);
        if (lacking.length > 0) throw new Error(`The browser for Bots ${librariesSentence(lacking).replace(/^it /, "")}.`, { cause: error });
        throw error;
      }
      const pid = findBoxPid(cp.profile);
      const box = lookAt(pid);
      try {
        if (pid === null) throw new Error("the browser's box could not be found after it started");
        const trial = await seccompTrial(pid, { waitMs: trialWaitMs });
        trialPassed = true;
        const page = context.pages()[0] ?? (await context.newPage());
        const opened = { context, page, pid, box, trial };
        open.set(botId, opened);
        return opened;
      } catch (error) {
        await Promise.race([context.close().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 2000))]);
        killBox(box);
        throw error;
      }
    },
    async close(botId) {
      const opened = open.get(botId);
      open.delete(botId);
      if (!opened) return;
      await Promise.race([opened.context.close().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 5000))]);
      killBox(opened.box);
    },
  };
}
