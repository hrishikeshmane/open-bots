/**
 * The launcher's push refusals (`PUT /v1/notifications`, `POST …/test`: `{ code, reason }`, from
 * apps/openbots/src/notify/egress.mjs and config.mjs) as one sentence each for Settings. The
 * launcher's own message is for logs and API clients; a person reads these. Unknown codes fall
 * back to that message, as a sentence.
 */

/** Which field a refusal is about (the form puts the sentence under it), or null for the form as a whole. */
export type PushRefusalField = "server" | "topic" | "token" | null;

export interface PushRefusal {
  readonly field: PushRefusalField;
  readonly text: string;
}

const LAN_SWITCH = "“My ntfy server is on my own network”";

const NTFY_STATUS: Readonly<Record<string, string>> = {
  "401": "The ntfy server refused the access token, or this topic needs one.",
  "403": "The ntfy server refused the access token, or this topic needs one.",
  "404": "There's no ntfy server at that address.",
  "413": "The ntfy server refused the push as too large.",
  "429": "The ntfy server is rate-limiting this topic. Try again in a minute.",
};

/** The launcher's message as a sentence: capital first, "; refusing" and "server: " dropped, a full stop. */
function asSentence(message: string): string {
  const text = message.replace(/^(?:server|topic|token): /, "").replace(/;\s*refusing$/, "").trim();
  if (text === "") return "The launcher refused that.";
  const capital = `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

/** One refusal as a field and a sentence. */
export function pushRefusalText(refusal: { readonly code?: string | null; readonly reason?: string | null; readonly error: string }): PushRefusal {
  const { code, reason } = refusal;
  switch (code) {
    case "private_address":
      return {
        field: "server",
        text:
          reason === "loopback"
            ? `That address is this machine. Turn on ${LAN_SWITCH} if your ntfy server runs here.`
            : `That address is on your private network. Turn on ${LAN_SWITCH} if that's intended.`,
      };
    case "blocked_address":
      switch (reason) {
        case "metadata":
          return { field: "server", text: "That address is a cloud metadata service: not allowed." };
        case "launcher_port":
          return { field: "server", text: "That port is OpenBots' own (its server, the launcher or the web app). Use your ntfy server's address." };
        case "user_t3_port":
          return { field: "server", text: "That port belongs to another app on this machine (3773 and 3774 are kept free for it). Use your ntfy server's address." };
        default:
          return { field: "server", text: "That address can't be a ntfy server (it's a reserved range). Check the address." };
      }
    case "https_required":
      return { field: "server", text: `A server on the internet needs https://. Plain http:// only works with ${LAN_SWITCH} on.` };
    case "bad_url":
      switch (reason) {
        case "credentials":
          return { field: "server", text: "Leave the user name and password out of the address; add an access token below instead." };
        case "query":
          return { field: "server", text: "Use just the server's address, without ? or #." };
        case "scheme":
          return { field: "server", text: "The address starts with https:// (or http:// for a server on your own network)." };
        case "path":
          return { field: "server", text: "The path after the server's name may only hold plain names, like /ntfy." };
        default:
          return { field: "server", text: "That doesn't look like a server address. Try https://ntfy.sh or your own, like https://ntfy.example.com." };
      }
    case "dns_failed":
      return { field: "server", text: "Couldn't find that server right now. Check the address, or try again when you're online." };
    case "bad_topic":
      return { field: "topic", text: "Topics use letters, digits, - and _ only (up to 64)." };
    case "no_topic":
      return { field: "topic", text: "Set a topic first: your phone subscribes to it in the ntfy app." };
    case "bad_token":
      return { field: "token", text: "Paste the token exactly as ntfy shows it: no spaces, up to 256 characters." };
    case "ntfy_status": {
      const status = reason ?? "";
      if (NTFY_STATUS[status]) return { field: null, text: NTFY_STATUS[status] };
      if (/^3\d\d$/.test(status)) return { field: "server", text: "The server redirected the push. Use the address it ends up at." };
      if (/^5\d\d$/.test(status)) return { field: null, text: "The ntfy server had an error. Try again later." };
      return { field: null, text: "The ntfy server refused the push." };
    }
    case "network":
      return { field: null, text: "Couldn't reach the ntfy server. Check the address and that the server is running." };
    case "timeout":
      return { field: null, text: "The ntfy server didn't answer in time. Try again." };
    case "rate_limited":
      return { field: null, text: "That's a lot of test pushes. Wait a minute, then try again." };
    default:
      return { field: null, text: asSentence(refusal.error) };
  }
}
