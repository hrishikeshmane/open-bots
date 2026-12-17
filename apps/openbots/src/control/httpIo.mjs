// A control API request read and its answer written: the body (JSON or raw bytes, bounded), the
// path's segments, and `send`, the one way an answer goes out. No state: server.mjs's request
// handler and its route table call them (the areas get `readJson` passed in).
import * as Connectors from "./connectors.mjs";
import { GuardError } from "./fsguard.mjs";
import { httpWord } from "../statusWords.mjs";

export function send(response, status, body, headers = {}) {
  // A body refused before it was read is drained, so a kept-alive connection stays usable.
  if (response.req && !response.req.complete) response.req.resume();
  const isBytes = body instanceof Uint8Array;
  // Every error says its status word (statusWords.mjs): its own, a known code's, else its status's.
  if (status >= 400 && !isBytes && typeof body?.error === "string") body = { ...body, word: httpWord(status, body) };
  const payload = body === undefined ? "" : isBytes ? body : JSON.stringify(body);
  response.writeHead(status, {
    "content-type": isBytes ? "application/octet-stream" : "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-length": Buffer.byteLength(payload),
    ...headers,
  });
  response.end(payload);
}

/** The body, up to `maxBytes`. A larger body is drained (bounded by requestTimeout) and refused with 413. */
function readBody(request, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = Number(request.headers["content-length"] ?? 0) > maxBytes;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) tooLarge = true;
      if (!tooLarge) chunks.push(chunk);
    });
    request.on("end", () => (tooLarge ? reject(new GuardError(413, "request body too large")) : resolve(Buffer.concat(chunks))));
    request.on("error", reject);
  });
}

/** Raw bytes (application/octet-stream), up to `maxBytes`. */
export async function readBytes(request, maxBytes) {
  const type = String(request.headers["content-type"] ?? "");
  if (!type.startsWith("application/octet-stream")) throw new GuardError(415, "expected application/octet-stream");
  return readBody(request, maxBytes);
}

export async function readJson(request, maxBytes = Connectors.MAX_JSON_BYTES) {
  const type = String(request.headers["content-type"] ?? "");
  if (!type.startsWith("application/json")) throw new GuardError(415, "expected application/json");
  const raw = await readBody(request, maxBytes);
  try {
    return raw.length === 0 ? {} : JSON.parse(raw.toString("utf8"));
  } catch {
    throw new GuardError(400, "invalid JSON");
  }
}

/** Path segments, percent-decoded; dot-segments, empty segments and bad escapes are refused. */
export function splitPath(rawUrl) {
  const pathname = String(rawUrl ?? "/").split("?")[0];
  if (!pathname.startsWith("/")) throw new GuardError(400, "bad path");
  const segments = pathname.slice(1).split("/");
  return segments.map((segment) => {
    let decoded;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new GuardError(400, "bad path encoding");
    }
    if (decoded === "" || decoded === "." || decoded === ".." || /[/\\\0]/.test(decoded)) throw new GuardError(400, "bad path segment");
    return decoded;
  });
}
