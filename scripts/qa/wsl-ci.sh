#!/bin/sh
# Inside WSL on the Windows CI runner (.github/workflows/windows-wsl.yml), as a plain user in a fresh
# Ubuntu: T3's development Node (checked against the sha256 install.sh pins for it), this
# checkout's `npm run setup`, then scripts/qa/wsl-e2e.mjs on the release tarball the Linux job
# packed. Logs and the Windows browser's screenshot go to OUT.
#
#   sh scripts/qa/wsl-ci.sh <folder holding openbots-<version>.tgz> <OUT>   (Windows or WSL paths)
set -eu
cd "$(dirname "$0")/../.."
# A Windows path (D:/a/_temp: wsl.exe drops the backslashes of D:\a\_temp on its way in) to WSL's.
to_wsl() {
  case "$1" in
    [A-Za-z]:*)
      slashed="$(printf '%s' "$1" | tr '\\' /)"
      wslpath -u "$slashed" 2>/dev/null || printf '/mnt/%s%s' "$(printf '%s' "$slashed" | cut -c1 | tr '[:upper:]' '[:lower:]')" "$(printf '%s' "$slashed" | cut -c3-)"
      ;;
    *) printf '%s' "$1" ;;
  esac
}
pack="$(to_wsl "$1")"
out="$(to_wsl "$2")"
mkdir -p "$out"

node_version="$(sed -n 's/^NODE_VERSION="\(.*\)"$/\1/p' install.sh)"
node_sha="$(sed -n 's/^NODE_SHA256_linux_x64="\(.*\)"$/\1/p' install.sh)"
node_dir="$HOME/node-v$node_version"
if [ ! -x "$node_dir/bin/node" ]; then
  curl -fsSL --proto =https -o /tmp/node.tar.gz "https://nodejs.org/dist/v$node_version/node-v$node_version-linux-x64.tar.gz"
  [ "$(sha256sum < /tmp/node.tar.gz | cut -d' ' -f1)" = "$node_sha" ] || { echo "the Node download doesn't match install.sh's pin" >&2; exit 1; }
  mkdir -p "$node_dir"
  tar -xzf /tmp/node.tar.gz -C "$node_dir" --strip-components 1
  rm -f /tmp/node.tar.gz
fi
PATH="$node_dir/bin:$PATH"
export PATH
node --version
npm install -g corepack@0.36.0 >/dev/null
corepack enable
npm run setup > "$out/setup.log" 2>&1 || { tail -n 40 "$out/setup.log"; exit 1; }
tail -n 3 "$out/setup.log"

tarball="$(ls "$pack"/openbots-*.tgz | head -n 1)"
status=0
node scripts/qa/wsl-e2e.mjs --tarball "$tarball" --scratch "$HOME/obw" --shot "$out/windows-browser.png" --keep || status=$?
cp "$HOME"/obw/*.log "$out"/ 2>/dev/null || true
exit "$status"
