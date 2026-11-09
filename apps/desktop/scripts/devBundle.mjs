// The dev .app bundle on macOS: a copy of Electron.app named "OpenBots (Dev)", with its own bundle
// id, icon and the `openbots-dev://` scheme, so notifications, the Dock and links say OpenBots.
// Adapted from T3 Code apps/desktop/scripts/electron-launcher.mjs (`buildMacLauncher`, see ../SYNC.md).
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const desktopDir = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
export const runtimeDir = NodePath.join(desktopDir, ".electron-runtime");
const DISPLAY_NAME = "OpenBots (Dev)";
const BUNDLE_ID = "com.openbots.desktop.dev";
const SCHEMES = ["openbots-dev"];
const BUNDLE_VERSION = 1;
const environmentFile = NodePath.join(runtimeDir, "dev-environment.sh");

function runChecked(command, args) {
  const result = NodeChildProcess.spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${[result.stdout, result.stderr].filter(Boolean).join("\n")}`.trim());
}

function setPlist(plistPath, key, type, value) {
  const encoded = type === "json" ? JSON.stringify(value) : value;
  for (const verb of ["-replace", "-insert"]) {
    if (NodeChildProcess.spawnSync("plutil", [verb, key, `-${type}`, encoded, plistPath]).status === 0) return;
  }
  throw new Error(`could not set ${key} in ${plistPath}`);
}

const quote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

/** The variables a link-launched app (LaunchServices gives it no shell environment) still gets. */
export function writeEnvironment(environment) {
  NodeFS.mkdirSync(runtimeDir, { recursive: true });
  const lines = Object.entries(environment)
    .filter(([, value]) => typeof value === "string" && value !== "")
    .map(([name, value]) => `if [ -z "\${${name}:-}" ]; then export ${name}=${quote(value)}; fi`);
  NodeFS.writeFileSync(environmentFile, `${lines.join("\n")}\n`);
}

function iconIcns(sourcePng) {
  const target = NodePath.join(runtimeDir, "icon.icns");
  if (NodeFS.existsSync(target) && NodeFS.statSync(target).mtimeMs >= NodeFS.statSync(sourcePng).mtimeMs) return target;
  const iconset = NodePath.join(NodeFS.mkdtempSync(NodePath.join(runtimeDir, "iconset-")), "icon.iconset");
  NodeFS.mkdirSync(iconset, { recursive: true });
  try {
    for (const size of [16, 32, 128, 256, 512]) {
      runChecked("sips", ["-z", String(size), String(size), sourcePng, "--out", NodePath.join(iconset, `icon_${size}x${size}.png`)]);
      runChecked("sips", ["-z", String(size * 2), String(size * 2), sourcePng, "--out", NodePath.join(iconset, `icon_${size}x${size}@2x.png`)]);
    }
    runChecked("iconutil", ["-c", "icns", iconset, "-o", target]);
    return target;
  } finally {
    NodeFS.rmSync(NodePath.dirname(iconset), { recursive: true, force: true });
  }
}

/** Builds (or reuses) the bundle and returns the executable to run: a sh launcher that execs Electron on this app. */
export function buildDevBundle(electronBinary) {
  const source = NodePath.resolve(NodePath.dirname(electronBinary), "../..");
  const bundle = NodePath.join(runtimeDir, `${DISPLAY_NAME}.app`);
  const launcherName = `${DISPLAY_NAME} Launcher`;
  const macos = NodePath.join(bundle, "Contents", "MacOS");
  const launcher = NodePath.join(macos, launcherName);
  const icon = iconIcns(NodePath.join(desktopDir, "resources", "icon.png"));
  const metadataFile = NodePath.join(runtimeDir, "metadata.json");
  const metadata = JSON.stringify({ BUNDLE_VERSION, source, sourceMtimeMs: NodeFS.statSync(source).mtimeMs, iconMtimeMs: NodeFS.statSync(icon).mtimeMs, BUNDLE_ID, SCHEMES, desktopDir });
  const script = `#!/bin/sh\nif [ -f ${quote(environmentFile)} ]; then . ${quote(environmentFile)}; fi\nexec ${quote(NodePath.join(macos, "Electron"))} ${quote(desktopDir)} "$@"\n`;
  const fresh = NodeFS.existsSync(launcher) && NodeFS.existsSync(metadataFile) && NodeFS.readFileSync(metadataFile, "utf8") === metadata && NodeFS.readFileSync(launcher, "utf8") === script;
  if (!fresh) {
    NodeFS.rmSync(bundle, { recursive: true, force: true });
    // verbatimSymlinks: framework links must stay inside the bundle or the helpers crash (T3's note).
    NodeFS.cpSync(source, bundle, { recursive: true, verbatimSymlinks: true });
    const plist = NodePath.join(bundle, "Contents", "Info.plist");
    for (const [key, value] of Object.entries({ CFBundleDisplayName: DISPLAY_NAME, CFBundleName: DISPLAY_NAME, CFBundleIdentifier: BUNDLE_ID, CFBundleExecutable: launcherName, CFBundleIconFile: "icon.icns" })) setPlist(plist, key, "string", value);
    setPlist(plist, "CFBundleURLTypes", "json", [{ CFBundleURLName: BUNDLE_ID, CFBundleURLSchemes: SCHEMES }]);
    setPlist(plist, "NSAutoFillRequiresTextContentTypeForOneTimeCodeOnMac", "json", true);
    for (const [helper, suffix] of [["Electron Helper.app", "helper"], ["Electron Helper (GPU).app", "helper.gpu"], ["Electron Helper (Plugin).app", "helper.plugin"], ["Electron Helper (Renderer).app", "helper.renderer"]]) {
      const helperPlist = NodePath.join(bundle, "Contents", "Frameworks", helper, "Contents", "Info.plist");
      if (NodeFS.existsSync(helperPlist)) setPlist(helperPlist, "CFBundleIdentifier", "string", `${BUNDLE_ID}.${suffix}`);
    }
    for (const name of ["icon.icns", "electron.icns"]) NodeFS.copyFileSync(icon, NodePath.join(bundle, "Contents", "Resources", name));
    NodeFS.writeFileSync(launcher, script, { mode: 0o755 });
    runChecked("codesign", ["--force", "--deep", "--sign", "-", "--timestamp=none", bundle]);
    NodeFS.writeFileSync(metadataFile, metadata);
  }
  runChecked("/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister", ["-f", bundle]);
  for (const scheme of SCHEMES) {
    runChecked("osascript", [
      "-l",
      "JavaScript",
      "-e",
      `ObjC.import("CoreServices"); const status = $.LSSetDefaultHandlerForURLScheme($.NSString.alloc.initWithUTF8String(${JSON.stringify(scheme)}), $.NSString.alloc.initWithUTF8String(${JSON.stringify(BUNDLE_ID)})); if (status !== 0) throw new Error("LSSetDefaultHandlerForURLScheme " + status);`,
    ]);
  }
  return launcher;
}
