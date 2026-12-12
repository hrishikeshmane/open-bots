// How a QA or dev script reads the server's port from the environment: flags always win; then
// OPEN_BOTS_SERVER_PORT, the current name (env.sh exports it); OPEN_BOTS_T3_PORT is its old name and
// is refused, saying the new one, unless it agrees with it. A script gives the launcher it starts its
// own port under the current name and drops the old one (docs/dev/qa.md "Ports").

/** The server port the environment names, or `fallback`; throws on the old name alone or a disagreement. */
export function serverPortFromEnv(env = process.env, fallback = "4773") {
  const current = env.OPEN_BOTS_SERVER_PORT;
  const old = env.OPEN_BOTS_T3_PORT;
  if (old !== undefined && old !== "" && old !== current) {
    throw new Error(current === undefined ? `OPEN_BOTS_T3_PORT is the old name of OPEN_BOTS_SERVER_PORT: set OPEN_BOTS_SERVER_PORT=${old} instead` : `OPEN_BOTS_SERVER_PORT=${current} and OPEN_BOTS_T3_PORT=${old} disagree; OPEN_BOTS_T3_PORT is the old name: unset it`);
  }
  return current ?? fallback;
}
