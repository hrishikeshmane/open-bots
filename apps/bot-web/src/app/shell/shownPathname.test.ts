/**
 * "Which page am I on" reads the shell's shown pathname (`useShell().pathname`), never the router's:
 * under a route modal the router says /settings while the page behind it is still on screen
 * (review r1: the room and side chat rows went dark, voice stopped, presence saw nobody watching).
 * A new read of `location.pathname` fails here until it is listed below with its reason, and a listed
 * file that no longer reads it fails until its line goes.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Reads that really mean the router's location, with why. */
const ALLOWED: Readonly<Record<string, string>> = {
  "app/shell/AppShell.tsx": "the shell itself: what it shows comes from the router's matches",
  "features/bots/OpenBotStarter.tsx": "a first landing on Home (not /settings) is where OpenBot may navigate; a modal must not be closed by it",
  "features/home/HomePage.tsx": "the one-Bot redirect runs only on / itself, never behind a route modal (it would close Settings)",
  "features/chat/ChatKeyGuard.tsx": "the address itself is the signal: it moves on to the next chat before the shown chat swaps, and keys typed then must not land here",
  "features/chat/MessageLink.tsx": "rewrites the address bar's own hash; skipped behind a modal (useInBackground)",
  "features/chat/roomMessageLink.ts": "a group chat's message link: only on the room's own address (never its settings modal's), and rewrites the address bar's own hash",
  "features/connection/PairPhoneRoute.tsx": "rewrites the address bar",
  "features/settings/rows.tsx": "the modal's own hash (a targeted fold)",
  "features/details/panelOpener.tsx": "an open request waits while the router is already at that Bot's chat: the shown page lags until the chat is drawn",
  "features/pwa/PwaOverlay.tsx": "the tab title names the page in front, a route modal included (\"Settings · OpenBots\" over a chat)",
};

function files(dir: string): Array<string> {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "sw" ? [] : files(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const readsLocation = (file: string) => /\blocation\.pathname\b|\buseLocation\(/.test(fs.readFileSync(path.join(src, file), "utf8"));

describe("the shown pathname", () => {
  it("no page reads the router's location to tell where it is", () => {
    const offenders = files(src)
      .map((file) => path.relative(src, file).split(path.sep).join("/"))
      .filter((file) => !(file in ALLOWED))
      .filter(readsLocation);
    expect(offenders).toEqual([]);
  });

  it("allows only files that still read it", () => {
    expect(Object.keys(ALLOWED).filter((file) => !fs.existsSync(path.join(src, file)) || !readsLocation(file))).toEqual([]);
  });
});
