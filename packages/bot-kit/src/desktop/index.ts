/**
 * @open-bots/bot-kit/desktop: the apps on this computer a Bot may use (docs/design/desktop-apps.md).
 * The desktop driver works the owner's real apps, so everything here narrows: deny by default, the
 * apps the owner picked and nothing else.
 *
 *   shape     DesktopApp (a macOS bundle id or a Linux executable path) and DesktopGrant (the
 *             apps, the whole screen, the clipboard, how long one driver run may last)
 *   refusals  refusedApp: apps no Bot may be given (terminals and shells, web browsers, password
 *             managers, file managers and system settings, the driver and OpenBots itself)
 *   tools     DRIVER_TOOLS: every tool the pinned driver serves and whether a Bot gets it;
 *             botTools(grant): the ones this Bot sees
 *   calls     callRefusal: the arguments a Bot may not pass even to a tool it has
 *   manifest  desktopManifest: the driver's bounded capability manifest (version 3 YAML) for one Bot
 *
 * Pure, with no imports, so the launcher can load it under Node's type stripping (kit.mjs).
 */

export type DesktopPlatform = "macos" | "linux";

/** One app a Bot may use. macOS names it by bundle id, Linux by its executable's absolute path. */
export type DesktopApp =
  | { readonly platform: "macos"; readonly name: string; readonly bundleId: string }
  | { readonly platform: "linux"; readonly name: string; readonly executable: string };

export interface DesktopGrant {
  readonly apps: ReadonlyArray<DesktopApp>;
  /** The whole screen (`desktop.display`): screenshots of everything and input anywhere. Off unless the owner turned it on. */
  readonly wholeScreen: boolean;
  /** Read and write the clipboard, text only. Off unless the owner turned it on. */
  readonly clipboard: boolean;
  /** One driver run ends after this many minutes (1 to 1440) ... */
  readonly expiresAfterMinutes?: number;
  /** ... or after this many minutes without a call (1 to expiresAfterMinutes). */
  readonly idleTimeoutMinutes?: number;
}

export const DESKTOP_SERVER = "desktop";
export const DEFAULT_EXPIRES_AFTER_MINUTES = 8 * 60;
export const DEFAULT_IDLE_TIMEOUT_MINUTES = 15;
/** The driver's own ceiling for `expires_after` (session_manifest.rs: "no more than 24h"). */
const MAX_EXPIRES_AFTER_MINUTES = 24 * 60;
const MAX_APPS = 50;
const MAX_NAME = 120;
const MAX_PATH = 4096;

// ---------------------------------------------------------------------------------------------
// Refusals

export type RefusedKind = "shell" | "browser" | "secrets" | "system" | "self";

/** Why OpenBots never lets a Bot use an app of this kind, in the owner's words. */
export const REFUSED_REASON: Readonly<Record<RefusedKind, string>> = {
  shell: "A terminal or a program that runs other programs would let the Bot run anything, outside its sandbox.",
  browser: "Your browser holds the sites you are signed in to. A Bot uses its own browser for websites.",
  secrets: "It holds your passwords and keys.",
  system: "It can change this computer's settings, or open, move and delete any file.",
  self: "It is part of OpenBots or of the driver itself.",
};

const MAC_REFUSED: ReadonlyArray<readonly [RefusedKind, RegExp]> = [
  ["shell", /^(com\.apple\.terminal|com\.googlecode\.iterm2|dev\.warp\.warp(-stable)?|net\.kovidgoyal\.kitty|io\.alacritty|org\.alacritty|com\.mitchellh\.ghostty|co\.zeit\.hyper|com\.github\.wez\.wezterm|com\.apple\.scripteditor2|com\.apple\.automator|com\.apple\.shortcuts|com\.microsoft\.vscode|com\.todesktop\..*cursor.*)$/],
  ["browser", /^(com\.apple\.safari(technologypreview)?|com\.google\.chrome(\..+)?|org\.chromium\.chromium|org\.mozilla\.(firefox|nightly|firefoxdeveloperedition)|com\.microsoft\.edgemac(\..+)?|com\.brave\.browser(\..+)?|company\.thebrowser\.browser|com\.operasoftware\.opera(\..+)?|com\.vivaldi\.vivaldi|app\.zen-browser\.zen)$/],
  ["secrets", /^(com\.apple\.keychainaccess|com\.apple\.passwords|com\.1password\.1password|com\.agilebits\.onepassword.*|com\.bitwarden\.desktop|org\.keepassxc\.keepassxc|com\.lastpass\.lastpassmacdesktop)$/],
  ["system", /^(com\.apple\.systempreferences|com\.apple\.settings.*|com\.apple\.finder|com\.apple\.activitymonitor|com\.apple\.diskutility|com\.apple\.installer|com\.apple\.securityagent)$/],
  ["self", /^(com\.trycua\.driver(\..+)?|com\.openbots\.desktop)$/],
];

const LINUX_REFUSED: ReadonlyArray<readonly [RefusedKind, RegExp]> = [
  [
    "shell",
    /^(sh|bash|zsh|fish|dash|ksh|mksh|tcsh|csh|nu|elvish|xonsh|env|sudo|doas|su|pkexec|ssh|xdg-open|gio|open|systemd-run|flatpak|snap|python[0-9.]*|node(js)?|deno|bun|perl[0-9.]*|ruby[0-9.]*|php[0-9.]*|lua[0-9.]*|java|osascript|gnome-terminal(-server)?|kgx|ptyxis|konsole|yakuake|xterm|uxterm|kitty|alacritty|ghostty|wezterm(-gui)?|tilix|terminator|xfce4-terminal|lxterminal|qterminal|mate-terminal|foot|footclient|st|urxvt|rxvt|tilda|guake|code|codium|cursor)$/,
  ],
  ["browser", /^(firefox(-esr|-bin)?|google-chrome(-stable|-beta|-unstable)?|chrome|chromium(-browser)?|brave(-browser)?|microsoft-edge(-stable|-beta|-dev)?|vivaldi(-stable)?|opera|epiphany|falkon|librewolf|zen(-browser)?)$/],
  ["secrets", /^(1password|bitwarden|keepassxc|seahorse|gnome-keyring(-daemon)?|kwalletmanager5?|kwalletd[56]?)$/],
  ["system", /^(nautilus|dolphin|thunar|nemo|pcmanfm(-qt)?|caja|gnome-control-center|systemsettings[5]?|gnome-system-monitor|plasma-systemmonitor|gparted|software-properties-gtk|gnome-software|discover|synaptic)$/],
  ["self", /^(cua-driver|openbots|open-bots|electron)$/],
];

/** The kind of app OpenBots never lets a Bot use, or null when the owner may pick it. */
export function refusedApp(app: DesktopApp): RefusedKind | null {
  if (app.platform === "macos") {
    const id = app.bundleId.trim().toLowerCase();
    return MAC_REFUSED.find(([, pattern]) => pattern.test(id))?.[0] ?? null;
  }
  const base = app.executable.slice(app.executable.lastIndexOf("/") + 1).toLowerCase();
  return LINUX_REFUSED.find(([, pattern]) => pattern.test(base))?.[0] ?? null;
}

// ---------------------------------------------------------------------------------------------
// The driver's tools

/**
 * What a Bot gets of each tool:
 *   read       sees an allowed app's windows (offered)
 *   act        clicks, types and opens an allowed app (offered; OpenBots may still ask, see the design)
 *   clipboard  offered only when the owner turned the clipboard on
 *   screen     offered only when the owner let the Bot see the whole screen
 *   session    used by OpenBots to label the run with the Bot's name, never by the Bot
 *   never      not offered, not in the manifest
 */
export type DriverToolUse = "read" | "act" | "clipboard" | "screen" | "session" | "never";

/**
 * Every tool the driver serves (68, from its generated tool reference), and what a Bot gets. A
 * tool missing here is never offered: a driver bump that adds one changes nothing until it is
 * reviewed and listed.
 */
export const DRIVER_TOOLS: Readonly<Record<string, DriverToolUse>> = {
  // Observe an allowed app
  list_apps: "read",
  list_windows: "read",
  get_window_state: "read",
  zoom: "read",
  verify_state: "read",
  // Act in an allowed app (background delivery only: callRefusal)
  click: "act",
  double_click: "act",
  right_click: "act",
  scroll: "act",
  type_text: "act",
  press_key: "act",
  hotkey: "act",
  set_value: "act",
  invoke_menu: "act",
  launch_app: "act",
  // The clipboard, text only, when granted
  clipboard_read: "clipboard",
  clipboard_write: "clipboard",
  // OpenBots' own session label
  start_session: "session",
  end_session: "session",
  // Never: batches and scripts get past the per-call checks
  run_steps: "never",
  run_script: "never",
  // Never: the owner's real browser and its signed-in sessions (a Bot has its own browser)
  page: "never",
  get_browser_state: "never",
  browser_prepare: "never",
  browser_navigate: "never",
  browser_motion_policy: "never",
  browser_click: "never",
  browser_type: "never",
  browser_select: "never",
  browser_pointer: "never",
  browser_dialog: "never",
  browser_set_input_files: "never",
  browser_download: "never",
  // The whole screen, when granted
  get_desktop_state: "screen",
  get_screen_size: "screen",
  // Never: raw pointer and window control (the owner's own mouse and focus)
  get_cursor_position: "never",
  move_cursor: "never",
  drag: "never",
  mouse_button_down: "never",
  mouse_button_up: "never",
  mouse_drag: "never",
  parallel_mouse_drag: "never",
  bring_to_front: "never",
  set_window_frame: "never",
  agent_display: "never",
  kill_app: "never",
  // Never: files on disk (recordings, replays)
  start_recording: "never",
  stop_recording: "never",
  get_recording_state: "never",
  replay_trajectory: "never",
  // Never: the driver's own settings, updates and installs
  set_config: "never",
  get_config: "never",
  check_for_update: "never",
  install_extension: "never",
  install_ffmpeg: "never",
  parse_visual_regions: "never",
  check_permissions: "never",
  health_report: "never",
  get_guide: "never",
  // Never: the agent cursor and other sessions (OpenBots sets the cursor's label itself)
  set_agent_cursor_enabled: "never",
  set_agent_cursor_motion: "never",
  set_agent_cursor_theme: "never",
  set_agent_cursor_badge: "never",
  get_agent_cursor_state: "never",
  get_session: "never",
  list_sessions: "never",
  // Never: deprecated or diagnostic
  get_accessibility_tree: "never",
  debug_window_info: "never",
};

const toolsOf = (...uses: ReadonlyArray<DriverToolUse>): ReadonlyArray<string> =>
  Object.keys(DRIVER_TOOLS).filter((name) => uses.includes(DRIVER_TOOLS[name] as DriverToolUse));

/** The driver tools a Bot with this grant sees, in a stable order. */
export function botTools(grant: Pick<DesktopGrant, "clipboard" | "wholeScreen">): ReadonlyArray<string> {
  return toolsOf("read", "act", ...(grant.clipboard === true ? (["clipboard"] as const) : []), ...(grant.wholeScreen === true ? (["screen"] as const) : []));
}

/** Every driver tool a Bot never sees, whatever its grant (the Claude deny rules and Codex's disabled tools). */
export const NEVER_TOOLS: ReadonlyArray<string> = toolsOf("never", "session");

/** Arguments that would reach past the grant: files on disk, the foreground, the whole screen, extra launch arguments. */
const FILE_ARGUMENTS = ["screenshot_out_file", "output_dir", "image_path", "file_path"];

/**
 * Why a call the Bot made must not reach the driver, or null. The driver's manifest is the
 * boundary; this refuses what the manifest does not constrain (launch_app's extra arguments and
 * URLs, session_manifest.rs authorize_launch) or what OpenBots chose to keep from Bots.
 */
export function callRefusal(tool: string, args: unknown, grant: DesktopGrant): string | null {
  const use = DRIVER_TOOLS[tool];
  if (use === undefined || use === "never" || use === "session") return `${tool} isn't available to this Bot.`;
  if (use === "clipboard" && grant.clipboard !== true) return "The clipboard is off for this Bot.";
  if (use === "screen" && grant.wholeScreen !== true) return "This Bot may see its apps' windows only, not the whole screen.";
  if (args !== undefined && (args === null || typeof args !== "object" || Array.isArray(args))) return "The arguments must be an object.";
  const given = (args ?? {}) as Record<string, unknown>;
  for (const key of FILE_ARGUMENTS) if (given[key] !== undefined) return `${tool} can't read or write files for a Bot (${key}).`;
  if (given.delivery_mode !== undefined && given.delivery_mode !== "background") return "A Bot works in the background only, so it never takes your mouse or keyboard.";
  const target = given.target as { kind?: unknown } | undefined;
  if (target !== undefined && (target === null || typeof target !== "object" || target.kind !== "window") && grant.wholeScreen !== true) {
    return "This Bot may act in its apps' windows only, not on the whole screen.";
  }
  if (tool === "launch_app") {
    for (const key of ["additional_arguments", "urls"]) {
      const value = given[key];
      if (value !== undefined && !(Array.isArray(value) && value.length === 0)) return `launch_app can open an allowed app, without ${key}.`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The manifest

export type ManifestResult = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly reason: string };

const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;

function appProblem(app: DesktopApp, platform: DesktopPlatform): string | null {
  if (app.platform !== platform) return `${app.name || "An app"} is a ${app.platform} app; this computer runs ${platform}.`;
  if (typeof app.name !== "string" || app.name.trim() === "" || app.name.length > MAX_NAME || CONTROL.test(app.name)) return "An app needs a short name.";
  if (app.platform === "macos") {
    if (app.bundleId.length > 255 || !BUNDLE_ID.test(app.bundleId)) return `${app.name}: "${app.bundleId}" is not a bundle id.`;
  } else {
    const file = app.executable;
    if (file.length > MAX_PATH || CONTROL.test(file) || !file.startsWith("/") || file.endsWith("/") || file.includes("//")) return `${app.name}: the program must be an absolute path.`;
    if (file.split("/").some((part) => part === "." || part === "..")) return `${app.name}: the program's path must not contain . or ..`;
  }
  const refused = refusedApp(app);
  return refused === null ? null : `${app.name}: ${REFUSED_REASON[refused]}`;
}

const minutes = (value: number | undefined, fallback: number): number | null =>
  value === undefined ? fallback : Number.isInteger(value) && value >= 1 ? value : null;

/** A string as a YAML double-quoted scalar (JSON's escapes are YAML's; control characters were refused). */
const quoted = (value: string): string => JSON.stringify(value);

/**
 * The driver's bounded capability manifest (version 3 YAML) for one Bot on this platform: the
 * grant's apps (each may be opened, never closed, all of its windows), the Bot's tools and the
 * session label, no files, no browser, the whole screen and the clipboard only when granted, an
 * expiry and an idle timeout. Everything else stays denied by the driver's default.
 */
export function desktopManifest(grant: DesktopGrant, platform: DesktopPlatform): ManifestResult {
  if (platform !== "macos" && platform !== "linux") return { ok: false, reason: "Apps on this computer work on macOS and Linux only." };
  if (!Array.isArray(grant.apps) || grant.apps.length === 0) return { ok: false, reason: "Pick at least one app." };
  if (grant.apps.length > MAX_APPS) return { ok: false, reason: `At most ${MAX_APPS} apps.` };
  const seen = new Set<string>();
  for (const app of grant.apps) {
    const problem = appProblem(app, platform);
    if (problem !== null) return { ok: false, reason: problem };
    const key = app.platform === "macos" ? `b:${app.bundleId.toLowerCase()}` : `e:${app.executable}`;
    if (seen.has(key)) return { ok: false, reason: `${app.name} is listed twice.` };
    seen.add(key);
  }
  const expires = minutes(grant.expiresAfterMinutes, DEFAULT_EXPIRES_AFTER_MINUTES);
  if (expires === null || expires > MAX_EXPIRES_AFTER_MINUTES) return { ok: false, reason: "A run lasts 1 minute to 24 hours." };
  const idle = minutes(grant.idleTimeoutMinutes, Math.min(DEFAULT_IDLE_TIMEOUT_MINUTES, expires));
  if (idle === null || idle > expires) return { ok: false, reason: "The idle timeout must be at least 1 minute and no longer than the run." };

  const lines = [
    "# Written by OpenBots for one Bot. Deny by default: only these tools, apps and switches.",
    "version: 3",
    `expires_after: ${expires}m`,
    `idle_timeout: ${idle}m`,
    "allow:",
    "  tools:",
    ...[...botTools(grant), ...toolsOf("session")].map((tool) => `    - ${tool}`),
    "resources:",
    "  apps:",
    ...grant.apps.flatMap((app) => [
      app.platform === "macos" ? `    - bundle_id: ${quoted(app.bundleId)}` : `    - executable: ${quoted(app.executable)}`,
      "      launch: true",
      "      windows: all",
      "      terminate: deny",
    ]),
    "  desktop:",
    `    display: ${grant.wholeScreen === true}`,
    ...(grant.clipboard === true ? ["  clipboard:", "    system_clipboard:", "      content_kind: [text]"] : []),
  ];
  return { ok: true, text: `${lines.join("\n")}\n` };
}
