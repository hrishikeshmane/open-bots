# Worktrees

Running several checkouts against the one shared dev server.

Every git worktree gets its own `vendor/t3code` checkout and install; the pnpm store and npm
cache are shared, so it is fast:

```sh
git worktree add .claude/worktrees/<name> -b <branch>   # or let your harness create it
cd .claude/worktrees/<name> && npm run setup            # ~30 s: local submodule clone (no network) + install
npm run check
OPEN_BOTS_WEB_PORT=5175 npm run dev:web                 # pick a free port per worktree
```

All worktrees share **one** isolated T3 server (:4773, `~/opne-bots-dev`). Any checkout can run
`npm run openbots -- start | restart | stop`: a lockfile serializes them, a running (or booting)
server is reused instead of duplicated, and the server runs from a self-contained runtime copy
in `~/opne-bots-dev/runtime/` (keyed by T3 version, never by checkout), so deleting a worktree
never breaks it. The fake provider points at the main checkout.

`npm run dev` works in a worktree too. When the shared server already runs on another web port, it
skips `start` (which would refuse the port) and prints the `pair --web-port` command for its own Vite.
Stopping it (Ctrl-C, or `kill` on its pid from a script) stops its Vite and frees the port; the
shared server keeps running for the other checkouts.

Each worktree runs its own Vite on its own port and pairs with a link for that port:

```sh
export OPEN_BOTS_WEB_PORT=5175        # used by both Vite and the launcher
npm run dev:web                       # http://127.0.0.1:5175
npm run openbots -- pair                    # link for :5175 (or: npm run openbots -- pair --web-port 5175)
```

A worktree that changes the control API tests it with `node scripts/qa/control-sidecar.mjs
[--port 4789] [--web-port 5175]` (this checkout's API on its own port, same state and token, no
restart of :4779), then pairs with `OPEN_BOTS_CONTROL_PORT=4789 npm run openbots -- pair --web-port 5175 --no-origins`.
The sidecar allows its bot-web origin in memory only; `--no-origins` keeps `pair` from writing it
into the shared `<state>/control/origins.json` too. QA scripts against a sidecar pair that way, and
tests use a temp state dir: never add origins to the shared file.

Footprint per worktree: ~500 MB checkout + ~850 MB `vendor/t3code/node_modules` (hard links
into the pnpm store); the server's archive (~94 MB) is one shared cache entry per machine.
