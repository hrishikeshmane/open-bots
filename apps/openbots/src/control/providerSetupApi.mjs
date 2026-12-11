// Control API routes for "Connect Claude" (bot-web's one setup screen): install Claude Code into
// OpenBots' own folder (../providerInstall.mjs) and sign the Bots in with Claude Code's own login
// (claudeSignIn.mjs). All on this loopback API, all `admin`: they change the computer, so a phone
// gets 403 local_only like every other machine-changing route (scopes.mjs).
//
//   GET  /v1/providers/claude                    { installed, install: {phase, receivedBytes, totalBytes, version, failure},
//                                                   signIn: {phase, url, needsCode, failure, startedAt} }
//   POST /v1/providers/claude/install {}         starts the install, or joins the one running
//   POST /v1/providers/claude/sign-in {}         starts Claude's login, or returns the one under way
//   POST /v1/providers/claude/sign-in/code {code} types the code from the sign-in page in (400 when it can't be one)
//   POST /v1/providers/claude/sign-in/cancel {}  stops the sign-in (it can be started again)
import { GuardError } from "./fsguard.mjs";

export const PROVIDER_SETUP_ROUTE_SCOPES = Object.freeze({
  "GET /v1/providers/claude": "admin",
  "POST /v1/providers/claude/install": "admin",
  "POST /v1/providers/claude/sign-in": "admin",
  "POST /v1/providers/claude/sign-in/code": "admin",
  "POST /v1/providers/claude/sign-in/cancel": "admin",
});

const object = (body, allowed) => {
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new GuardError(400, "a JSON object", "bad_input");
  const extra = Object.keys(body).find((key) => !allowed.includes(key));
  if (extra !== undefined) throw new GuardError(400, `unknown field ${extra}`, "bad_input");
  return body;
};

/** `installer` (createClaudeInstaller), `signIn` (createClaudeSignIn), `claudePath()`: the CLI as the launcher finds it, or null. */
export function providerSetupRoutes({ installer, signIn, claudePath, readJson }) {
  const view = () => ({ installed: claudePath() !== null, install: installer.state(), signIn: signIn.state() });
  return [
    ["GET", ["v1", "providers", "claude"], () => view()],
    ["POST", ["v1", "providers", "claude", "install"], async (request) => {
      object(await readJson(request), []);
      installer.start();
      return view();
    }],
    ["POST", ["v1", "providers", "claude", "sign-in"], async (request) => {
      object(await readJson(request), []);
      signIn.start();
      return view();
    }],
    ["POST", ["v1", "providers", "claude", "sign-in", "code"], async (request) => {
      const body = object(await readJson(request), ["code"]);
      const result = signIn.submitCode(body.code);
      if (!result.ok) throw new GuardError(result.reason === "bad-code" ? 400 : 409, result.reason === "bad-code" ? "That isn't a sign-in code: copy the whole code from the sign-in page." : "Nothing is waiting for a code: start signing in again.", result.reason === "bad-code" ? "bad_input" : "not_waiting");
      return view();
    }],
    ["POST", ["v1", "providers", "claude", "sign-in", "cancel"], async (request) => {
      object(await readJson(request), []);
      signIn.cancel();
      return view();
    }],
  ];
}
