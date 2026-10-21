// The host side of the Bot's way in (CONTRACT "The socket protocol"): a Unix socket per Bot,
// `<state>/computer/<bot>/host.sock` (0600, in a 0700 dir every Bot session is denied), speaking
// newline-delimited JSON. The `computer` MCP server (mcp.mjs) says hello first; the host trusts
// the socket's path, not the hello, and refuses a hello naming another Bot. Then each request
// `{id, tool, args, ctx}` gets exactly one response with the same id; many may be in flight.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";

/** A line longer than this ends the connection (a request is small; images only go the other way). */
export const MAX_REQUEST_BYTES = 256 * 1024;
const CALL_ID = /^[A-Za-z0-9_-]{1,80}$/;
const ID_TEXT = /^[\x20-\x7e]{1,200}$/;

const asId = (value) => (typeof value === "string" && ID_TEXT.test(value) ? value : null);

/** The request's `ctx`, kept to the fields the host uses and their shapes, plus the connection's id. */
export function requestCtx(raw, connId) {
  const ctx = raw && typeof raw === "object" ? raw : {};
  return {
    threadId: asId(ctx.threadId),
    sessionId: asId(ctx.sessionId),
    callId: typeof ctx.callId === "string" && CALL_ID.test(ctx.callId) ? ctx.callId : null,
    connId,
  };
}

let nextConnId = 0;

/**
 * The inode of the socket at the other end of `socket` (an accepted Unix connection), or null.
 * Node has no SO_PEERCRED, but the kernel's socket table (`ss -x`, sock_diag) names each
 * connection's peer inode; ours is `/proc/self/fd/<fd>`'s.
 */
export function peerInodeOf(socket, sockPath, { run = execFileSync } = {}) {
  const fd = socket?._handle?.fd;
  if (!Number.isInteger(fd) || fd < 0) return null;
  let own;
  try {
    own = /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/self/fd/${fd}`))?.[1];
  } catch {
    return null;
  }
  if (!own) return null;
  let table;
  try {
    table = run("ss", ["-xnH", "src", sockPath], { encoding: "utf8", timeout: 3000, env: { PATH: "/usr/sbin:/usr/bin:/sbin:/bin" }, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
  for (const line of String(table).split("\n")) {
    // `u_str ESTAB 0 0 <local path> <local inode> <peer> <peer inode>`: read from the end (a path may hold spaces).
    const words = line.trim().split(/\s+/);
    if (words.length >= 6 && words.at(-3) === own && /^\d+$/.test(words.at(-1))) return words.at(-1);
  }
  return null;
}

/**
 * Why the process that said hello is not this Bot's `computer` MCP server, or null when it is:
 * the pid it claims must hold this very connection (its peer inode, `peerInode`; skipped only
 * when the socket table can't be read), run as this user, from `node …/computer/mcp.mjs`, with
 * its working directory one of `folders` (the Bot's folder: Claude and Codex start a stdio server
 * there). The limit: a process of this user outside every sandbox, started from the Bot folder as
 * the MCP server, passes; Bot sessions can't reach the socket at all (`<state>/computer/` is denied
 * to them, sandbox and tools).
 */
export function peerProblem({ pid, peerInode, folders, uid = process.getuid(), procRoot = "/proc" }) {
  if (!Number.isInteger(pid) || pid <= 1) return "no process named";
  const proc = path.join(procRoot, String(pid));
  try {
    if (fs.statSync(proc).uid !== uid) return "another user's process";
    if (peerInode !== null && peerInode !== undefined) {
      const holds = fs.readdirSync(path.join(proc, "fd")).some((fd) => {
        try {
          return fs.readlinkSync(path.join(proc, "fd", fd)) === `socket:[${peerInode}]`;
        } catch {
          return false;
        }
      });
      if (!holds) return "the process named isn't the one connected";
    }
    const argv = fs.readFileSync(path.join(proc, "cmdline"), "utf8").split("\0");
    if (!argv.some((arg) => /(^|\/)computer\/mcp\.mjs$/.test(arg))) return "not the computer's MCP server";
    const cwd = fs.realpathSync(path.join(proc, "cwd"));
    const allowed = folders.map((folder) => {
      try {
        return fs.realpathSync(folder);
      } catch {
        return null;
      }
    });
    if (!allowed.includes(cwd)) return "not started from this Bot's folder";
  } catch {
    return "the process is gone";
  }
  return null;
}

/**
 * Serves one Bot's socket. `handle({ tool, args, ctx })` answers a request with
 * `{ ok: true, result }` or `{ ok: false, error: { code, message } }` (a throw becomes
 * browser_failed). `onClose(ctx)` runs when a connection ends (its session's grants end with it
 * when nothing named the session). `verifyPeer({ pid, socket })` answers why a hello's process
 * may not connect, or null (peerProblem). Resolves `{ close() }` once listening.
 */
export async function serveSocket({ sockPath, botId, handle, onClose = () => {}, log = () => {}, verifyPeer = null }) {
  const conns = new Set();
  const server = net.createServer((socket) => {
    const connId = ++nextConnId;
    conns.add(socket);
    let hello = false;
    let buffer = "";
    const send = (message) => {
      if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
    };
    const answer = async (message) => {
      if (message === null || typeof message !== "object" || Array.isArray(message)) {
        send({ id: null, ok: false, error: { code: "bad_args", message: "Each line must be a JSON object." } });
        return;
      }
      const id = typeof message.id === "number" || typeof message.id === "string" ? message.id : null;
      if (message.hello !== undefined) {
        if (message.hello?.botId !== botId) {
          send({ id, ok: false, error: { code: "refused", message: "This computer belongs to another Bot." } });
          socket.end();
          return;
        }
        const problem = verifyPeer ? await verifyPeer({ pid: message.hello?.pid, socket }) : null;
        if (problem) {
          log(`computer ${botId}: refused a connection (${problem})`);
          send({ id, ok: false, error: { code: "refused", message: "Only this Bot's computer tools may use its browser." } });
          socket.end();
          return;
        }
        hello = true;
        send({ id, ok: true });
        return;
      }
      if (!hello) {
        send({ id, ok: false, error: { code: "refused", message: "Say hello first." } });
        return;
      }
      if (typeof message.tool !== "string") {
        send({ id, ok: false, error: { code: "bad_args", message: "No tool named." } });
        return;
      }
      let response;
      try {
        response = await handle({ tool: message.tool, args: message.args && typeof message.args === "object" && !Array.isArray(message.args) ? message.args : {}, ctx: requestCtx(message.ctx, connId) });
      } catch (error) {
        log(`computer ${botId}: ${message.tool} failed: ${error?.stack ?? error}`);
        response = { ok: false, error: { code: "browser_failed", message: String(error?.message ?? error).split("\n")[0] } };
      }
      send({ id, ...response });
    };
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      buffer += chunk;
      if (buffer.length > MAX_REQUEST_BYTES && !buffer.includes("\n")) {
        socket.destroy();
        return;
      }
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.trim() === "") continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          send({ id: null, ok: false, error: { code: "bad_args", message: "That line isn't JSON." } });
          continue;
        }
        void answer(message);
      }
    });
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      conns.delete(socket);
      try {
        onClose({ threadId: null, sessionId: null, callId: null, connId });
      } catch {
        // best effort
      }
    });
  });
  fs.rmSync(sockPath, { force: true });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(sockPath, () => {
      server.off("error", reject);
      resolve();
    });
  });
  fs.chmodSync(sockPath, 0o600);
  return {
    get connections() {
      return conns.size;
    },
    async close() {
      for (const socket of conns) socket.destroy();
      await new Promise((resolve) => server.close(() => resolve()));
      fs.rmSync(sockPath, { force: true });
    },
  };
}
