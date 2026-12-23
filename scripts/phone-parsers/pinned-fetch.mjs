// Loaded (`--import`) into the library's own copy step, which fetches by URL: here `fetch` answers
// only the files phoneParsers.mjs already checked, each checked once more as it is handed over, and
// reaches no network. `OPENBOTS_PHONE_PARSERS`: `{ url: { file, sha256 } }`.
import * as crypto from "node:crypto";
import * as fs from "node:fs";

const files = JSON.parse(process.env.OPENBOTS_PHONE_PARSERS ?? "{}");

globalThis.fetch = async (input) => {
  const url = String(input?.url ?? input);
  const pinned = Object.hasOwn(files, url) ? files[url] : null;
  if (pinned === null) throw new Error(`${url} has no digest in scripts/phone-parsers/pins.json: not fetched`);
  const bytes = fs.readFileSync(pinned.file);
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== pinned.sha256) throw new Error(`${pinned.file} is not the pinned ${url}`);
  return new Response(bytes);
};
