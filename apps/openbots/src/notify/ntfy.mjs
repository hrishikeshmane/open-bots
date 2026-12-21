// Publishing one push to ntfy (https://docs.ntfy.sh/publish/#publish-as-json): POST the server's
// root with `{ topic, message, title?, priority, tags, click? }`, the access token as a bearer.
// JSON keeps non-ASCII Bot names intact (headers would need RFC 2047). Through egress.mjs only:
// resolved and checked, pinned, no redirects. Never logs or returns the token or the body.
import { boundedLookupAll } from "../boundedLookup.mjs";
import { EgressError, pinnedRequest, resolveServer } from "./egress.mjs";

export const MAX_TITLE = 120;
export const MAX_MESSAGE = 1000;

const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** What a refused publish means, in words (the server's own body is never shown). */
export function ntfyStatusHint(status) {
  if (status === 401 || status === 403) return "the server refused the access token (or this topic needs one)";
  if (status === 404) return "there is no ntfy at this URL";
  if (status === 413) return "the push was too large";
  if (status === 429) return "the server is rate-limiting this topic or address; try again later";
  if (status >= 300 && status < 400) return "the server redirected (redirects are not followed; use the final URL)";
  if (status >= 500) return "the ntfy server had an error";
  return "the server refused the push";
}

/** The JSON body for ntfy, cut to its limits. */
export function ntfyBody(topic, message) {
  return {
    topic,
    message: cut(String(message.message ?? ""), MAX_MESSAGE) || "OpenBots",
    ...(message.title ? { title: cut(String(message.title), MAX_TITLE) } : {}),
    priority: message.priority === 4 ? 4 : message.priority === 2 ? 2 : 3,
    tags: Array.isArray(message.tags) ? message.tags.filter((tag) => /^[a-z0-9_]{1,40}$/.test(tag)).slice(0, 3) : [],
    ...(message.click ? { click: String(message.click) } : {}),
  };
}

/**
 * Sends `message` ({ title, message, priority, tags, click }) to the configured topic.
 * `config`: { server, topic, allowPrivateNetwork }; `token`: the access token or null;
 * `loopbackPorts`: the launcher's own loopback ports (config.mjs `launcherLoopbackPorts`).
 * Resolves `{ status }` (2xx); rejects with EgressError (codes from egress.mjs, or `ntfy_status`).
 */
// Looked up on the event loop with one deadline (boundedLookup.mjs), so a push in flight never holds
// the launcher's stop; the request goes only to the address resolveServer checked (pinnedRequest).
const PUSH_LOOKUP = boundedLookupAll();

export async function publishNtfy(config, token, message, { lookup = PUSH_LOOKUP, loopbackPorts, timeoutMs = 10_000 } = {}) {
  if (typeof config.topic !== "string" || config.topic === "") throw new EgressError("no topic set", "no_topic");
  const target = await resolveServer(config.server, { allowPrivate: config.allowPrivateNetwork === true, ...(lookup ? { lookup } : {}), ...(loopbackPorts ? { loopbackPorts } : {}) });
  const result = await pinnedRequest(target, {
    method: "POST",
    path: `${target.path}/`,
    headers: {
      "content-type": "application/json",
      "user-agent": "open-bots-launcher",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(ntfyBody(config.topic, message)),
    timeoutMs,
  });
  if (result.status < 200 || result.status >= 300) throw new EgressError(`ntfy answered ${result.status}: ${ntfyStatusHint(result.status)}`, "ntfy_status", String(result.status));
  return result;
}
