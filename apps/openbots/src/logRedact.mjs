// `openbots logs` prints the launcher's and T3's logs. T3's start banner holds its owner pairing
// token ("Token: …", "Pairing URL: …/pair#token=…") and the same as a QR code, whatever
// T3CODE_NO_BROWSER says (fresh-install QA FI-14). The files stay as T3 wrote them (0600); what
// `logs` shows is redacted.

const BLOCKS = /[▀-▟]/gu;
/** A QR code row: block characters and spaces only, at least a few blocks. */
const isQrRow = (line) => /^[\s▀-▟]+$/u.test(line) && (line.match(BLOCKS)?.length ?? 0) >= 4;

/** One log line with every secret value replaced by `[redacted]`. */
export function redactLogLine(line) {
  return String(line)
    .replace(/(\b(?:token|pairing code|credential)\s*:\s*)\S+/giu, "$1[redacted]")
    .replace(/([#?&](?:token|controlToken|credential|code|secret)=)[^&\s"'<>]+/giu, "$1[redacted]")
    .replace(/(\bBearer\s+)[A-Za-z0-9._~+/=-]{8,}/gu, "$1[redacted]");
}

/** Log text with secret values redacted and every QR code collapsed to one `[QR code redacted]` line. */
export function redactLog(text) {
  const out = [];
  let inQr = false;
  for (const line of String(text).split("\n")) {
    if (isQrRow(line)) {
      if (!inQr) out.push("  [QR code redacted]");
      inQr = true;
      continue;
    }
    inQr = false;
    out.push(redactLogLine(line));
  }
  return out.join("\n");
}

// The server is an internal abstraction (docs/build/PLAN.md): `openbots logs` labels its lines as
// the server's and says its product's names the way OpenBots does (QA v0.2 C3); `--raw` shows them
// as written, and the file keeps what T3 wrote. Only the product's names: "T3 Code", "the T3
// server" and "T3 Connect" (the remote link: QA v0.4 bug 12, no name of it in parentheses either;
// `--raw` has it for a search).
// Never a bare "T3" (`ls T3`, "Compare T3 and T4", `[T3] boot`), a `T3:` token, a key=value field,
// JSON, quoted text, a path or an id (`t3.bin`, `mcp__t3-code__*`, `T3CODE_HOME`, `OPEN_BOTS_T3_PORT`).
/** T3's relay ("T3 Connect", "the T3 Connect link"): the remote link. */
const CONNECT = /\b(the\s+)?T3\s+Connect(?:\s+link)?\b(?![:=])/g;
const CONNECT_COPY = "remote link";
/** "T3 Code", "T3 Code server", "the T3 server" (with its article), never a bare "T3". */
const PRODUCT = /(?<![\w./\\:=[-])(?:([Tt]he|[Aa]n?)\s+)?(?:T3\s+Code(?:\s+[Ss]erver)?|(?<=[Tt]he\s+)T3\s+[Ss]erver)\b(?![\w./\\:=\]-])/g;
/** What the rewrite never enters: JSON, quoted text, a key=value field, a path, a dotted or dashed name. */
const KEPT = /\{[^\n]*\}|"[^"\n]*"|(?<!\w)'[^'\n]*'(?!\w)|`[^`\n]*`|\S+=\S*|\S*[\\/]\S*|\S+\.[A-Za-z0-9]{1,8}\b/g;

/** At the start of the line (after a timestamp or a level, too). */
const lineStart = (before) => /^(?:\W*|\[[^\]]*\]\s*(?:\w+(?: \(#\d+\))?:\s*)?)$/.test(before);

/**
 * The server's own binary in a stack frame or a message: the runtime copy's path
 * (`file:///…/runtime/t3-<version>-linux-x64-glibc-compat/t3.bin`, `…/t3`, `…\\t3.exe`), said as
 * "the server" (QA v0.5 bug 11); the line and column after it stay.
 */
const SERVER_BINARY = /(?:file:\/\/)?[^\s'"`()]*[\\/]runtime[\\/]t3-[^\s'"`()\\/]+[\\/]t3(?:\.bin|\.exe)?(?![\w.-])/g;

/** One line of the server's log in OpenBots' words ("T3 Code server is ready." → "The server is ready."). */
export function serverLogLine(line) {
  const text = String(line).replace(SERVER_BINARY, "the server");
  if (!/T3/.test(text)) return text;
  const free = (part, offset) =>
    part
      .replace(CONNECT, (_match, the) => `${the ?? ""}${CONNECT_COPY}`)
      .replace(PRODUCT, (_match, article, index, current) => {
        const noun = article !== undefined && /^an?$/i.test(article) ? "a server" : "the server";
        return lineStart(text.slice(0, offset) + current.slice(0, index)) ? `${noun[0].toUpperCase()}${noun.slice(1)}` : noun;
      });
  let out = "";
  let at = 0;
  for (const kept of text.matchAll(KEPT)) {
    out += free(text.slice(at, kept.index), at) + kept[0];
    at = kept.index + kept[0].length;
  }
  return out + free(text.slice(at), at);
}

/** The server's log as `openbots logs` shows it: redacted, then in OpenBots' words. */
export function serverLogText(text) {
  return redactLog(text).split("\n").map(serverLogLine).join("\n");
}
