/**
 * "Which page am I on" reads the shell's shown pathname (`useShell().pathname`), never the router's:
 * under a route modal the router says /settings while the page behind it is still on screen
 * (review r1: the room and side chat rows went dark, voice stopped, presence saw nobody watching).
 * A new read of `location.pathname` fails here until it is listed below with its reason.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Reads that really mean the router's location, with why. */
const ALLOWED: Readonly<Record<string, string>> = {
  "app/shell/AppShell.tsx": "the shell itself: what it shows comes from the router's matches",
  "app/shell/appModal.ts": "records the router's href to step back to",
  "features/bots/OpenBotStarter.tsx": "a first landing on Home (not /settings) is where OpenBot may navigate; a modal must not be closed by it",
  "features/bots/TemplateTiles.tsx": "the /welcome route itself (outside the modal)",
  "features/home/HomePage.tsx": "the one-Bot redirect runs only on / itself, never behind a route modal (it would close Settings)",
  "features/chat/MessageLink.tsx": "rewrites the address bar's own hash; skipped behind a modal (useInBackground)",
  "features/channels/ContinuePage.tsx": "rewrites the address bar",
  "features/chat/CardLink.tsx": "rewrites the address bar",
  "features/connection/PairPhoneRoute.tsx": "rewrites the address bar",
  "features/settings/SettingsPage.tsx": "the modal's own hash (its section)",
  "features/settings/rows.tsx": "the modal's own hash (a targeted fold)",
};

function files(dir: string): Array<string> {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "sw" ? [] : files(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("the shown pathname", () => {
  it("no page reads the router's location to tell where it is", () => {
    const offenders = files(src)
      .map((file) => path.relative(src, file).split(path.sep).join("/"))
      .filter((file) => !(file in ALLOWED))
      .filter((file) => /\blocation\.pathname\b|\buseLocation\(/.test(fs.readFileSync(path.join(src, file), "utf8")));
    expect(offenders).toEqual([]);
  });
});
