// Turning remote access on from the web app (POST /v1/remote/on): the CLI's own flow
// (remoteCli.mjs `turnOn`: read Tailscale, the one Serve mapping, the self-test through the
// tailnet name), run by the supervisor in the background, one at a time, with its progress.
// `GET /v1/remote` carries `turnOn` so the switch shows what the launcher is doing, never more.
//
//   idle ──start──▶ running(phase: tailscale → serve → check) ──▶ done | failed ──start──▶ running …
//
// Only the master token on a local request starts it (server.mjs, scope `device:mint`): never a
// phone, never a remote request.

/** `enable({ progress, warn })` → the record now on (remoteCli `turnOn`); throws with `word`. `onChange()` after each step. */
export function createTurnOnJob({ enable, onChange = () => {}, now = () => new Date() }) {
  let state = { state: "idle", phase: null, startedAt: null, endedAt: null, error: null, warning: null };
  const set = (patch) => {
    state = { ...state, ...patch };
    onChange();
  };
  return {
    /** Starts it; false when one is running already. */
    start() {
      if (state.state === "running") return false;
      set({ state: "running", phase: "tailscale", startedAt: now().toISOString(), endedAt: null, error: null, warning: null });
      void Promise.resolve()
        .then(() => enable({ progress: (phase) => set({ phase }), warn: (text) => set({ warning: String(text).slice(0, 600) }) }))
        .then(
          () => set({ state: "done", phase: null, endedAt: now().toISOString() }),
          (error) => set({ state: "failed", phase: null, endedAt: now().toISOString(), error: { message: String(error?.message ?? error).slice(0, 600), word: typeof error?.word === "string" ? error.word : "TAILSCALE_PROBLEM" } }),
        );
      return true;
    },
    status: () => state,
  };
}
