#!/usr/bin/env bash
# Start a throwaway Executor v2 for the connectors integration test.
#
# Everything lives under $DEV_ROOT (default ~/opne-bots-dev/executor): npm cache,
# data dir, keys and logs. Loopback only, telemetry and update checks off. Keys are generated once
# into $DEV_ROOT/secrets (mode 0600) and passed via EXECUTOR_API_KEY / EXECUTOR_ENCRYPTION_KEY, so
# Executor never touches the OS keychain. Never point this at a real Executor data dir.
#
#   integration/executor-dev.sh            # foreground; Ctrl+C to stop
#   EXECUTOR_DEV_PORT=4399 integration/executor-dev.sh
#   EXECUTOR_BIN=<path>/executor integration/executor-dev.sh   # that release binary instead of npx (e.g. one
#                                                            # the launcher installed, patched for an old glibc)
set -euo pipefail

DEV_ROOT="${DEV_ROOT:-$HOME/opne-bots-dev/executor}"
PORT="${EXECUTOR_DEV_PORT:-4399}"
# The pinned release (executor-pin.json at the repo root) unless EXECUTOR_VERSION names another.
PIN="$(cd "$(dirname "$0")/../../.." && pwd)/executor-pin.json"
VERSION="${EXECUTOR_VERSION:-$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).version' "$PIN")}"

case "$PORT" in 3773|3774) echo "refusing port $PORT" >&2; exit 2;; esac

mkdir -p "$DEV_ROOT"/{npm-cache,data,secrets,logs,home}
chmod 700 "$DEV_ROOT/secrets"
if [ ! -s "$DEV_ROOT/secrets/api.key" ]; then
  node -e 'require("node:fs").writeFileSync(process.argv[1], require("node:crypto").randomBytes(32).toString("base64url"), { mode: 0o600 })' "$DEV_ROOT/secrets/api.key"
fi
if [ ! -s "$DEV_ROOT/secrets/encryption.key" ]; then
  node -e 'require("node:fs").writeFileSync(process.argv[1], require("node:crypto").randomBytes(32).toString("hex"), { mode: 0o600 })' "$DEV_ROOT/secrets/encryption.key"
fi

export npm_config_cache="$DEV_ROOT/npm-cache"
export npm_config_update_notifier=false
export DO_NOT_TRACK=1
export EXECUTOR_DISABLE_ANALYTICS=1
export EXECUTOR_NO_UPDATE_CHECK=1
export EXECUTOR_DATA_DIR="$DEV_ROOT/data"
export EXECUTOR_PORT="$PORT"
# workerd looks for Debian-style CA paths; point it at the host bundle when present.
if [ -z "${SSL_CERT_FILE:-}" ] && [ -r /etc/pki/tls/certs/ca-bundle.crt ]; then export SSL_CERT_FILE=/etc/pki/tls/certs/ca-bundle.crt; fi
EXECUTOR_API_KEY="$(cat "$DEV_ROOT/secrets/api.key")"
EXECUTOR_ENCRYPTION_KEY="$(cat "$DEV_ROOT/secrets/encryption.key")"
export EXECUTOR_API_KEY EXECUTOR_ENCRYPTION_KEY

cd "$DEV_ROOT"
# Executor's npm launcher (beta.37 does; beta.18 ran from node_modules) unpacks its executable in ~/.executor/v2/launcher:
# a HOME of its own keeps that under $DEV_ROOT too.
export HOME="$DEV_ROOT/home"
if [ -n "${EXECUTOR_BIN:-}" ]; then exec nice -n 10 "$EXECUTOR_BIN" serve "$@"; fi
exec nice -n 10 npx -y "executor@$VERSION" serve "$@"
