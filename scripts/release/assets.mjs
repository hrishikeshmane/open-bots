#!/usr/bin/env node
// What a release holds, in one place: the release workflow checks the built files against this
// list, writes their SHA256SUMS and the draft's notes from it, and install.sh and
// `openbots update` ask for these names.
//
//   node scripts/release/assets.mjs --version              prints `version=<v>` (the one version the
//                                                          launcher, the web app and the desktop app share)
//   node scripts/release/assets.mjs --dir DIR [--notes F]  checks DIR holds exactly the release's files,
//                                                          writes DIR/SHA256SUMS, prints a table of them
//                                                          (Markdown) and writes the release notes to F
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const REPO = "hrishikeshmane/open-bots";
export const SUMS = "SHA256SUMS";
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

/** Every file of release `version` but SHA256SUMS, each with what it is. */
export function expectedAssets(version) {
  return [
    { name: `openbots-${version}.tgz`, what: "The OpenBots command and web app (what `install.sh` installs)" },
    { name: "install.sh", what: "The one-line installer" },
    { name: `OpenBots-${version}-arm64.dmg`, what: "Desktop app, macOS on Apple silicon" },
    { name: `OpenBots-${version}-arm64-mac.zip`, what: "The same app as a zip (`install.sh --app` takes it)" },
    { name: `OpenBots-${version}-x86_64.AppImage`, what: "Desktop app, Linux x64" },
    { name: `OpenBots-${version}-amd64.deb`, what: "Desktop app, Debian and Ubuntu x64" },
    { name: `OpenBots-${version}-arm64.AppImage`, what: "Desktop app, Linux arm64" },
    { name: `OpenBots-${version}-arm64.deb`, what: "Desktop app, Debian and Ubuntu arm64" },
  ];
}

/** The version every package of a release shares; throws when they disagree. */
export function releaseVersion(root = REPO_ROOT) {
  const versions = Object.fromEntries(["openbots", "bot-web", "desktop"].map((name) => [name, JSON.parse(fs.readFileSync(path.join(root, "apps", name, "package.json"), "utf8")).version]));
  const unique = [...new Set(Object.values(versions))];
  if (unique.length !== 1) throw new Error(`a release is one version, but apps/*/package.json say ${JSON.stringify(versions)}`);
  if (!VERSION.test(unique[0])) throw new Error(`${JSON.stringify(unique[0])} isn't a release version`);
  return unique[0];
}

/** What `names` (a folder's files) lack or carry beyond release `version`: `{ missing, extra }`. */
export function checkAssets(names, version) {
  const expected = expectedAssets(version).map((asset) => asset.name);
  return { missing: expected.filter((name) => !names.includes(name)), extra: names.filter((name) => name !== SUMS && !expected.includes(name)) };
}

const mb = (bytes) => (bytes < 1048576 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

/** The draft's notes: how to install, the files, and what to know about the Mac build. */
export function releaseNotes(version, rows) {
  const download = `https://github.com/${REPO}/releases/download/v${version}`;
  return [
    `## Install`,
    "",
    `**Desktop app.** Download it for your computer from the files below and open it. It needs nothing else installed.`,
    "",
    `**In a terminal** (a server, or no desktop):`,
    "",
    "```sh",
    `curl -fsSL https://raw.githubusercontent.com/${REPO}/main/install.sh | sh`,
    "```",
    "",
    `Already installed? \`openbots update\` moves to this release and goes back by itself if it doesn't start.`,
    "",
    `## Files`,
    "",
    "| File | Size | What |",
    "| --- | --- | --- |",
    ...rows.map((row) => `| [${row.name}](${download}/${row.name}) | ${mb(row.size)} | ${row.what} |`),
    "",
    `\`SHA256SUMS\` lists the sha256 of every file. The installer and \`openbots update\` check it before anything runs.`,
    "",
    `## On a Mac`,
    "",
    `This build isn't signed with an Apple developer certificate yet. The first time you open a copy your browser downloaded, macOS says "OpenBots" Not Opened. **Click Done, not Move to Trash** (Move to Trash is the highlighted button, so don't press Return). Then open **System Settings**, **Privacy & Security**, scroll to "OpenBots was blocked", and choose **Open Anyway**. A copy installed with \`install.sh --app\` opens without that step.`,
    "",
    `A Bot's own browser works on Linux only today. On a Mac everything else works: chats, connected apps, routines, group chats.`,
    "",
    `On a Mac, a Bot's shell can reach a site or another computer on your network once you allow that host on a card. On Linux it has no network at all. Either way it can't reach OpenBots itself. [What Bots can reach](https://github.com/${REPO}/blob/v${version}/docs/guide/safety.md)`,
    "",
    `## What this alpha hasn't been tried on`,
    "",
    `It's an early test version. These were built and checked by automated tests, but no person has run them on the real thing yet. Tell us what you find.`,
    "",
    `- **Always on across a real reboot on Linux.** It works on a Mac. On Linux a test runs it under a real systemd: it comes back after a crash and when systemd restarts, but no real reboot yet.`,
    `- **The Linux desktop app on a real desktop.** A test with no screen checks a second launch, \`openbots://\` links and the tray's menu, but not a real panel or window manager.`,
    `- **The Mac app's menu-bar item, opening at login and the global shortcut.**`,
    `- **An iPhone.** The web app is checked at phone size in a desktop browser only.`,
    `- **Windows.** It runs inside WSL 2 and opens in your Windows browser, tried on a Windows Server test machine, not yet by a person on Windows 10 or 11. [On Windows](https://github.com/${REPO}/blob/v${version}/docs/guide/windows.md)`,
    "",
    `Guide: https://github.com/${REPO}/blob/v${version}/docs/guide/install.md`,
    "",
  ].join("\n");
}

function main() {
  const { values } = parseArgs({ options: { version: { type: "boolean", default: false }, dir: { type: "string" }, notes: { type: "string" } } });
  const version = releaseVersion();
  if (values.version) return void process.stdout.write(`version=${version}\n`);
  if (!values.dir) throw new Error("pass --version, or --dir <the folder of built files>");
  const dir = path.resolve(values.dir);
  const names = fs.readdirSync(dir).sort();
  const { missing, extra } = checkAssets(names, version);
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(`${dir} isn't the ${version} release:${missing.length ? ` missing ${missing.join(", ")};` : ""}${extra.length ? ` not part of it: ${extra.join(", ")}` : ""}`);
  }
  const rows = expectedAssets(version).map((asset) => {
    const file = path.join(dir, asset.name);
    return { ...asset, size: fs.statSync(file).size, sha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") };
  });
  for (const row of rows) if (row.size === 0) throw new Error(`${row.name} is empty`);
  fs.writeFileSync(path.join(dir, SUMS), `${rows.map((row) => `${row.sha256}  ${row.name}`).join("\n")}\n`);
  if (values.notes) fs.writeFileSync(path.resolve(values.notes), releaseNotes(version, rows));
  process.stdout.write([`### OpenBots ${version}: ${rows.length} files, ${mb(rows.reduce((sum, row) => sum + row.size, 0))}`, "", "| File | Size | sha256 |", "| --- | ---: | --- |", ...rows.map((row) => `| ${row.name} | ${mb(row.size)} | \`${row.sha256}\` |`), ""].join("\n"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`[openbots] error: ${error.message}\n`);
    process.exit(1);
  }
}
