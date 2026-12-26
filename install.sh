#!/bin/sh
# Installs OpenBots from a GitHub release, and updates it the same way:
#
#   curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh -s -- --app
#
# Options (after `sh -s --` when piped):
#   --version X   install exactly release X (default: the newest stable release, else the newest
#                 prerelease while there is no stable one)
#   --app         install the desktop app instead of the command (macOS on Apple silicon: an
#                 OpenBots.app in ~/Applications; Linux: an AppImage)
#   --yes         answer setup's and update's questions with their defaults
#   --no-setup    install the command but don't run `openbots setup` (scripts, tests)
#   --dry-run     print what would happen; write nothing
#   --help
#   -- ARGS       everything after `--` goes to the `openbots setup` (or `openbots update`) it runs
#
# Environment: OPEN_BOTS_HOME (state dir, default ~/.openbots), OPEN_BOTS_BIN_DIR (where the
# `openbots` command goes, default ~/.local/bin), NO_COLOR. Tests only:
# OPEN_BOTS_RELEASE_TEST_BASE_URL=http://127.0.0.1:<port>, a local copy of the release site.
#
# Needs sh, curl or wget, tar and sha256sum or shasum. Never uses sudo, never writes outside your
# home and never edits your shell's startup files (the `openbots setup` it hands over to turns on
# the always-on service: a user service, a login item, or two lines in your crontab; `-- --no-service`
# skips it). The release's openbots-<version>.tgz is checked
# against its SHA256SUMS before anything in it is unpacked or run. It runs on the `node` on your
# PATH when that is Node 24.13.1 or newer, else on a private Node it downloads into the state dir
# (checked against the sha256 pinned below), never touching the system's.
#
# Everything runs from main(), called on the last line: a download cut short runs nothing.
set -eu

REPO="hrishikeshmane/open-bots"
NODE_VERSION="26.14.0"
NODE_MIN="24.13.1"
# sha256 of each Node tarball, from nodejs.org/dist/v26.14.0/SHASUMS256.txt and, for the glibc 2.17
# build (Linux x64 with a glibc older than 2.28), unofficial-builds.nodejs.org's.
NODE_SHA256_linux_x64="a7fa9204c3f21869de0e3e6658ad8fbd119ade99de373d5791c3b72a7f34341c"
NODE_SHA256_linux_arm64="206121672327663b8b41d73a3a72bd412f4e5d336aad55cbdb3abe4af06787c7"
NODE_SHA256_darwin_arm64="1c65aaa7d4f1a86e3448f09c536ea45f6e23e2ef472390eee080e9a8deb9a1fe"
NODE_SHA256_linux_x64_glibc_217="7246f95a8b7c15169886b10be73125aec216449e885afdb59e5fbc7ef052231c"

fail() {
  if "${tty_err:-false}"; then printf '\r\033[2K' >&2; fi
  printf 'openbots install: %s\n' "$1" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Installs OpenBots from its GitHub release (run it again to update or repair).

  curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh [-s -- OPTIONS]

  --version X   install exactly release X
  --app         the desktop app instead of the command
  --yes         answer setup's questions with their defaults
  --no-setup    install the command only; `openbots setup` finishes later
  --dry-run     print the plan, write nothing
  -- ARGS       pass ARGS on to `openbots setup` (or `openbots update`)

Environment: OPEN_BOTS_HOME (default ~/.openbots), OPEN_BOTS_BIN_DIR (default ~/.local/bin).
EOF
}

# `~/x` for a path under $HOME, for messages.
short() {
  # shellcheck disable=SC2088 # a literal ~ for people to read
  case "$1" in
    "$HOME") printf '~' ;;
    "$HOME"/*) printf '~/%s' "${1#"$HOME"/}" ;;
    *) printf '%s' "$1" ;;
  esac
}

# An absolute path without trailing slashes (relative ones are taken from the working directory).
absolute() {
  p="$1"
  case "$p" in /*) ;; *) p="$(pwd -P)/$p" ;; esac
  while [ "${p%/}" != "$p" ] && [ "$p" != / ]; do p="${p%/}"; done
  printf '%s' "$p"
}

# The canonical spelling of $1: its nearest existing folder resolved (`cd -P`), the rest appended.
canonical() {
  rest=
  probe="$1"
  while [ ! -d "$probe" ]; do
    rest="/${probe##*/}$rest"
    probe="${probe%/*}"
    [ -n "$probe" ] || probe=/
  done
  found="$(CDPATH='' cd -P -- "$probe" && pwd)"
  # The root itself: "/" and "/x" make "/x", never "//x" (a path whose folders don't exist yet).
  if [ "$found" = / ] && [ -n "$rest" ]; then found=; fi
  printf '%s%s' "$found" "$rest"
}

# Refuses a folder OpenBots must not write: outside your home, the home itself, or a live T3
# server's state dir (~/.t3 and $OPEN_BOTS_LIVE_T3_DIRS, which the launcher refuses too).
check_dir() {
  label="$1" dir="$2"
  for spelling in "$dir" "$(canonical "$dir")"; do
    inside=false
    for base in "$HOME" "$home_real"; do
      case "$spelling" in "$base"/?*) inside=true ;; esac
    done
    "$inside" || fail "$label $dir is outside your home ($HOME): pick a folder inside it"
  done
  live_dirs=".t3${OPEN_BOTS_LIVE_T3_DIRS:+:$OPEN_BOTS_LIVE_T3_DIRS}"
  old_ifs="$IFS"
  IFS=:
  for live in $live_dirs; do
    [ -n "$live" ] || continue
    case "$live" in /*) ;; *) live="$HOME/$live" ;; esac
    for spelling in "$dir" "$(canonical "$dir")"; do
      for each in "$live" "$(canonical "$live")"; do
        case "$spelling/" in "$each"/*) IFS="$old_ifs"; fail "$label $dir is inside another app's live server folder $each: pick another" ;; esac
        case "$each/" in "$spelling"/*) IFS="$old_ifs"; fail "$label $dir holds another app's live server folder $each: pick another" ;; esac
      done
    done
  done
  IFS="$old_ifs"
}

# Sleeps 1, 2, then 4 s before retrying a 408, 429, 5xx or network error (T3 Code's installer).
backoff() {
  case "$1" in 408 | 429) ;; 4??) return 1 ;; esac
  [ "$2" -lt 4 ] && sleep "$((1 << ($2 - 1)))"
}

# A line saying what it is doing while nothing else is printed (T3 Code's installer does the same):
# at a terminal it is redrawn in place and cleared by the next line, so it costs no line to read.
step() {
  if "$tty_err"; then printf '\r\033[2K  %s' "$1" >&2; fi
}
step_done() {
  if "$tty_err"; then printf '\r\033[2K' >&2; fi
}

# fetch URL FILE [ACCEPT] [progress]: 0, 44 on a 404, else 1 (with the status on stderr).
# https only (redirects too), except the loopback test site. With progress at a terminal, curl's
# bar shows while it downloads and is wiped once it is done: a finished bar is nothing to read.
fetch() {
  if command -v curl >/dev/null 2>&1; then
    bar=-sS
    if [ "${4:-}" = progress ] && "$tty_err"; then bar=-#; fi
    attempt=1
    while :; do
      code=0
      status="$(curl $bar -L --proto "$curl_proto" --proto-redir "$curl_proto" -H "Accept: ${3:-*/*}" -w '%{http_code}' "$1" -o "$2")" || code=$?
      # curl's finished bar ends its own line: up one line and clear it.
      if [ "$bar" = -# ] && [ "$code" -eq 0 ]; then printf '\033[1A\r\033[2K' >&2; fi
      case "$code:$status" in 0:2??) break ;; esac
      backoff "$status" "$attempt" || break
      attempt=$((attempt + 1))
    done
    [ "$code" -eq 0 ] || return 1
    case "$status" in
      2??) return 0 ;;
      404) return 44 ;;
      *) printf 'openbots install: %s answered HTTP %s\n' "$1" "$status" >&2; return 1 ;;
    esac
  elif command -v wget >/dev/null 2>&1; then
    quiet=-q
    if [ "${4:-}" = progress ] && "$tty_err"; then quiet="-q --show-progress"; fi
    # shellcheck disable=SC2086 # $quiet is one or two flags
    wget $quiet --server-response --header="Accept: ${3:-*/*}" "$1" -O "$2" 2>"$2.headers" && rm -f "$2.headers" && return 0
    if grep -q ' 404 ' "$2.headers" 2>/dev/null; then rm -f "$2.headers"; return 44; fi
    tail -n 3 "$2.headers" >&2
    rm -f "$2.headers"
    return 1
  else
    fail "curl or wget is needed: install one of them, then run this again"
  fi
}

# fetch_text URL ACCEPT: a small answer (a release list) on stdout, kept in memory, never in a
# file; returns 0, 44 on a 404, 43 when refused for asking too often (403, 429), else 1. wget can't
# tell them apart: 1 for all.
fetch_text() {
  if command -v curl >/dev/null 2>&1; then
    nl='
'
    attempt=1
    while :; do
      code=0
      out="$(curl -sSL --proto "$curl_proto" --proto-redir "$curl_proto" -H "Accept: $2" -w "$nl%{http_code}" "$1")" || code=$?
      status="${out##*"$nl"}"
      case "$code:$status" in 0:2??) break ;; esac
      backoff "$status" "$attempt" || break
      attempt=$((attempt + 1))
    done
    [ "$code" -eq 0 ] || return 1
    case "$status" in
      2??) printf '%s\n' "${out%"$nl"*}"; return 0 ;;
      404) return 44 ;;
      403 | 429) return 43 ;;
      *) printf 'openbots install: %s answered HTTP %s\n' "$1" "$status" >&2; return 1 ;;
    esac
  else
    wget -q -O - --header="Accept: $2" "$1" 2>/dev/null
  fi
}

checksum() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum < "$1" | cut -d' ' -f1
  else shasum -a 256 < "$1" | cut -d' ' -f1; fi
}

# The sha256 SHA256SUMS ($1) lists for the file named $2 ("<64 hex>  <name>", or " *<name>").
listed_sum() {
  awk -v name="$2" '($2 == name || $2 == "*" name) && $1 ~ /^[0-9a-f]+$/ && length($1) == 64 { print $1; exit }' "$1"
}

# 0 when version $1 >= $2 (numbers only: major.minor.patch).
version_ge() {
  a="$1" b="$2"
  for _ in 1 2 3; do
    x="${a%%.*}" y="${b%%.*}"
    case "$x" in '' | *[!0-9]*) x=0 ;; esac
    case "$y" in '' | *[!0-9]*) y=0 ;; esac
    [ "$x" -gt "$y" ] && return 0
    [ "$x" -lt "$y" ] && return 1
    case "$a" in *.*) a="${a#*.}" ;; *) a=0 ;; esac
    case "$b" in *.*) b="${b#*.}" ;; *) b=0 ;; esac
  done
  return 0
}

# The Node version $1 runs as (empty when it doesn't run).
node_version() {
  "$1" -e 'process.stdout.write(process.versions.node)' 2>/dev/null </dev/null || true
}

# A Node at $1 that runs and is new enough.
node_ok() {
  [ -n "$1" ] && [ -x "$1" ] || return 1
  v="$(node_version "$1")"
  [ -n "$v" ] && version_ge "$v" "$NODE_MIN"
}

# `"tag_name": "vX"` of the GitHub release JSON on stdin (one release object): X, or nothing.
latest_tag() {
  tr ',' '\n' | sed -n 's/^[[:space:]{]*"tag_name":[[:space:]]*"v\([0-9][^"]*\)".*/\1/p' | head -n 1
}

# The first release in the list on stdin (GitHub's API, newest first) that is not a draft. Each
# object's fields are split on commas; a release starts at its own "url" (…/releases/<id>).
first_release() {
  tr ',' '\n' | awk '
    /^[[:space:]{[]*"url":[[:space:]]*"[^"]*\/releases\/[0-9]+"/ { tag = ""; draft = "" }
    /^[[:space:]{]*"tag_name":/ { if (match($0, /"v[0-9][^"]*"/)) tag = substr($0, RSTART + 2, RLENGTH - 3) }
    /^[[:space:]{]*"draft":[[:space:]]*(true|false)/ { draft = ($0 ~ /true/) ? "true" : "false" }
    tag != "" && draft == "false" { print tag; exit }
  '
}

# A strict release version (it names a folder).
valid_version() {
  printf '%s' "$1" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'
}

# The versions the repository's releases feed on stdin names (Atom, no API quota), highest first:
# links to this repository's own release pages whose tag is a release version, compared part by part
# as `openbots update` does (install.mjs newerVersion). Names only: what one leads to is checked as always.
feed_versions() {
  sed -n 's/^[[:space:]]*<link rel="alternate" type="text\/html" href="\([^"]*\)"\/>[[:space:]]*$/\1/p' | while IFS= read -r href; do
    case "$href" in "$web/releases/tag/v"*) tag="${href#"$web/releases/tag/v"}" ;; *) continue ;; esac
    if [ "${#tag}" -le 64 ] && valid_version "$tag"; then printf '%s\n' "$tag"; fi
  done | LC_ALL=C awk '
    function newer(a, b,   x, y, n, m, i) {
      n = split(a, x, /[.-]/); m = split(b, y, /[.-]/)
      for (i = 1; i <= n || i <= m; i++) {
        if (i > n) return y[i] !~ /^[0-9]+$/
        if (i > m) return x[i] ~ /^[0-9]+$/
        if (x[i] ~ /^[0-9]+$/ && y[i] ~ /^[0-9]+$/) { if (x[i] + 0 != y[i] + 0) return x[i] + 0 > y[i] + 0 }
        else if (x[i] "" != y[i] "") return x[i] "" > y[i] ""
      }
      return 0
    }
    { at = ++count; while (at > 1 && newer($0, all[at - 1])) { all[at] = all[at - 1]; at-- } all[at] = $0 }
    END { for (i = 1; i <= count; i++) print all[i] }'
}

# The name of the desktop app's file in release $1, for this computer (run as "$(app_file X)": a
# subshell, so the version it sets is its own).
app_file() {
  version="$1"
  case "$os-$arch" in
    darwin-*) printf '%s' "OpenBots-$version-arm64-mac.zip" ;;
    *-x64) printf '%s' "OpenBots-$version-x86_64.AppImage" ;;
    *) printf '%s' "OpenBots-$version-arm64.AppImage" ;;
  esac
}

# Whether release $1 is there with what this run installs: 0 when its SHA256SUMS lists the file and
# the file is there, 44 when one of them isn't (the feed also names a bare tag and a release that is
# still a draft), else 1 (no answer).
release_there() {
  if "$app"; then file="$(app_file "$1")"; else file="openbots-$1.tgz"; fi
  there=0
  sums="$(fetch_text "$web/releases/download/v$1/SHA256SUMS" '*/*' 2>/dev/null)" || there=$?
  [ "$there" -eq 0 ] || return "$there"
  [ -n "$(printf '%s\n' "$sums" | listed_sum - "$file")" ] || return 44
  if command -v curl >/dev/null 2>&1; then
    status="$(curl -sIL --proto "$curl_proto" --proto-redir "$curl_proto" -o /dev/null -w '%{http_code}' "$web/releases/download/v$1/$file" 2>/dev/null)" || return 1
    case "$status" in 2??) return 0 ;; 404) return 44 ;; *) return 1 ;; esac
  fi
  wget -q --spider "$web/releases/download/v$1/$file" 2>/dev/null
}

# Runs "$@" with the terminal as its input when one exists and --yes wasn't passed (under
# `curl | sh` stdin is the pipe), else with no input (its questions take their defaults).
# While it runs, a Ctrl-C is the launcher's to explain (setup says how to carry on).
run_handed() {
  handed=true
  # The probe runs in a subshell: a redirection that fails on `:` (a special builtin) ends a POSIX
  # shell, and dash (Debian's and Ubuntu's sh) then exited 2 here, silently, with no terminal.
  if ! "$yes" && (: </dev/tty) 2>/dev/null; then
    "$@" </dev/tty
  else
    "$@" </dev/null
  fi
}

# Ctrl-C before the launcher has it: one line instead of a cut-off progress bar and nothing.
# Every step checks before it changes anything, so the same command carries on.
interrupted() {
  if ! "${handed:-false}"; then
    if "${tty_err:-false}"; then printf '\r\033[2K' >&2; else printf '\n' >&2; fi
    printf 'Install stopped. Run the same command again to carry on.\n' >&2
  fi
  exit 130
}

# ---- Windows through WSL (docs/guide/windows.md) -------------------------------------------------
# One block, kept in step with the launcher's apps/openbots/src/wsl.mjs. WSL 2 is Linux with the
# Linux sandbox, so OpenBots installs as on Linux and opens in the Windows browser over WSL's
# forwarded 127.0.0.1. Refused: WSL 1 (no sandbox for a Bot's commands), the desktop app (not made
# for WSL), and a state or command folder on a Windows drive (/mnt/c: slow, and every file there
# reads as open to everyone). Sets `wsl` (empty, or "2") and `wsl_distro`.
wsl_check() {
  wsl='' wsl_distro="${WSL_DISTRO_NAME:-}"
  [ "$os" = linux ] || return 0
  kernel="$(uname -r 2>/dev/null || true)"
  case "$kernel" in
    *Microsoft*) case "$kernel" in *WSL2*) wsl=2 ;; *) wsl=1 ;; esac ;;
    *microsoft*) wsl=2 ;;
    *) if [ -n "$wsl_distro" ]; then wsl=2; else return 0; fi ;;
  esac
  if [ "$wsl" = 1 ]; then
    fail "this is WSL 1${wsl_distro:+ ($wsl_distro)}, where a Bot's commands can't be kept in their sandbox: make it WSL 2 in PowerShell (wsl --set-version ${wsl_distro:-<name>} 2), then run this again"
  fi
  if "$app"; then
    fail "the desktop app isn't made for WSL: run this without --app, then open OpenBots in your Windows browser"
  fi
  for each in "$state" "$bin_dir"; do
    case "$(canonical "$each")" in
      /mnt/[a-zA-Z] | /mnt/[a-zA-Z]/*) fail "$each is on a Windows drive, where files are slow and every file reads as open to everyone: keep OpenBots on WSL's own disk (the default ~/.openbots and ~/.local/bin are)" ;;
    esac
  done
}

# The line that says what was found (empty outside WSL).
wsl_line() {
  [ -n "$wsl" ] || return 0
  printf '  WSL 2%s found: OpenBots runs here as on Linux and opens in your Windows browser\n' "${wsl_distro:+ ($wsl_distro)}"
}
# ---- end of the WSL block -------------------------------------------------------------------------

cleanup() {
  if [ -n "${staging:-}" ] && [ -d "$staging" ]; then
    chmod -R u+w "$staging" 2>/dev/null || true
    rm -rf "$staging"
  fi
  # A state dir this run made and left empty (a refused download) goes too.
  if "${made_state:-false}"; then rmdir "$state" 2>/dev/null || true; fi
}

main() {
  version=
  app=false
  yes=false
  yes_flag=
  setup=true
  dry_run=false
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --version) [ "$#" -ge 2 ] || fail "--version needs a version, like --version 0.6.0"; version="$2"; shift ;;
      --version=*) version="${1#--version=}" ;;
      --app) app=true ;;
      --yes | -y) yes=true yes_flag=--yes ;;
      --no-setup) setup=false ;;
      --dry-run) dry_run=true ;;
      --help | -h) usage; exit 0 ;;
      --) shift; break ;;
      *) fail "unknown option $1 (--help lists them; options for setup go after --)" ;;
    esac
    shift
  done
  version="${version#v}"
  [ -z "$version" ] || valid_version "$version" || fail "--version takes a release version like 0.6.0, not $version"

  if [ -z "${HOME:-}" ] || [ "$HOME" = / ]; then fail "HOME isn't set to your home folder"; fi
  HOME="$(absolute "$HOME")"
  home_real="$(canonical "$HOME")"
  tty_err=false
  if [ -t 2 ] && [ "${TERM:-}" != dumb ]; then tty_err=true; fi
  bold='' reset=''
  if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-}" != dumb ]; then
    bold="$(printf '\033[1m')" reset="$(printf '\033[0m')"
  fi

  # Where releases come from: GitHub over https, or a loopback test copy of it.
  web="https://github.com/${REPO}"
  api="https://api.github.com/repos/${REPO}"
  node_site="https://nodejs.org/dist/v${NODE_VERSION}"
  node_site_217="https://unofficial-builds.nodejs.org/download/release/v${NODE_VERSION}"
  curl_proto="=https"
  if [ -n "${OPEN_BOTS_RELEASE_TEST_BASE_URL:-}" ]; then
    test_base="$OPEN_BOTS_RELEASE_TEST_BASE_URL"
    case "$test_base" in http://127.0.0.1:*) test_port="${test_base#http://127.0.0.1:}" ;; *) test_port= ;; esac
    case "$test_port" in
      "" | *[!0-9]*) fail "OPEN_BOTS_RELEASE_TEST_BASE_URL must be http://127.0.0.1:<port> (a test copy of the release site on this computer), not $test_base" ;;
    esac
    web="$test_base" api="$test_base/api" node_site="$test_base/node" node_site_217="$test_base/node" curl_proto="=http"
  fi

  # This computer.
  case "$(uname -s)" in
    Linux) os=linux ;;
    Darwin) os=darwin ;;
    *) fail "OpenBots runs on Linux and macOS, not $(uname -s)" ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) arch=x64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) fail "OpenBots runs on x64 and arm64, not $(uname -m)" ;;
  esac
  # A shell under Rosetta reports x86_64 on an Apple silicon Mac.
  if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then arch=arm64; fi
  [ "$os-$arch" != darwin-x64 ] || fail "OpenBots needs a Mac with Apple silicon: its chat server has no Intel Mac build. Run it on a Linux machine instead and open it from this Mac's browser."
  libc=
  if [ "$os" = linux ]; then
    if ldd --version 2>&1 | grep -qi musl || ls /lib/ld-musl-* >/dev/null 2>&1; then
      fail "this Linux uses musl, which OpenBots' chat server doesn't run on: use a glibc distribution (Debian, Ubuntu, Fedora, ...)"
    fi
    libc="$(getconf GNU_LIBC_VERSION 2>/dev/null | sed -n 's/^glibc //p')"
    [ -n "$libc" ] || libc="$(ldd --version 2>/dev/null | sed -n '1s/.* \([0-9][0-9]*\.[0-9][0-9]*\)$/\1/p')"
  fi
  command -v tar >/dev/null 2>&1 || fail "tar is needed: install it, then run this again"
  command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1 || fail "sha256sum or shasum is needed: install one of them (coreutils), then run this again"
  command -v curl >/dev/null 2>&1 || command -v wget >/dev/null 2>&1 || fail "curl or wget is needed: install one of them, then run this again"

  # Where things go.
  state="$(absolute "${OPEN_BOTS_HOME:-$HOME/.openbots}")"
  bin_dir="$(absolute "${OPEN_BOTS_BIN_DIR:-$HOME/.local/bin}")"
  check_dir "the state folder (OPEN_BOTS_HOME)" "$state"
  "$app" || check_dir "the command's folder (OPEN_BOTS_BIN_DIR)" "$bin_dir"
  wsl_check

  # Which release (looked up in memory: nothing is written before the plan is printed).
  why=
  step "Finding the newest release..."
  if [ -n "$version" ]; then
    why="as asked"
  else
    fetch_status=0
    answer="$(fetch_text "$web/releases/latest" application/json)" || fetch_status=$?
    case "$fetch_status" in
      0) version="$(printf '%s\n' "$answer" | latest_tag)" ;;
      44) ;;
      43) fail "$web refused to answer (it limits how often one address may ask): wait a while, or pass --version X" ;;
      *) fail "couldn't reach $web: check your connection, then run this again" ;;
    esac
    if [ -n "$version" ]; then
      why="the newest release"
    else
      if answer="$(fetch_text "$api/releases?per_page=30" application/json 2>/dev/null)"; then
        version="$(printf '%s\n' "$answer" | first_release)"
        [ -n "$version" ] || fail "there is no OpenBots release yet: see $web/releases"
      else
        # The API answers one address 60 times an hour, and an office shares one: the feed names the
        # versions without it. The highest one that is really there is taken.
        for each in $(fetch_text "$web/releases.atom" application/atom+xml 2>/dev/null | feed_versions); do
          there=0
          release_there "$each" || there=$?
          if [ "$there" -eq 0 ]; then version="$each"; break; fi
          # wget can't tell "not there" from no answer: the next one is tried.
          if [ "$there" -ne 44 ] && command -v curl >/dev/null 2>&1; then break; fi
        done
        [ -n "$version" ] || fail "GitHub didn't say which release is the newest (it limits how often one address may ask): wait a while, or name the version from $web/releases: sh -s -- --version X"
      fi
      why="the newest prerelease: there is no stable release yet"
    fi
    valid_version "$version" || fail "the newest release's tag v$version isn't a version this installer knows: pass --version X"
  fi
  step_done

  # What is installed now: the version `current` points at, the Node its command runs on.
  installed=
  if [ -L "$state/app/current" ] && [ -f "$state/app/current/bin/openbots.mjs" ]; then
    installed="$(readlink "$state/app/current")"
    installed="${installed##*/}"
  fi

  if "$app"; then
    install_app
    return
  fi

  # Which Node runs OpenBots: the one the install's command already runs on (so a second run
  # changes nothing), else the `node` on PATH when it is new enough, else a private one.
  node=
  node_from=
  if [ -n "$installed" ] && [ -f "$state/config/install.json" ]; then
    recorded="$(sed -n 's/^[[:space:]]*"nodePath":[[:space:]]*"\(.*\)",\{0,1\}$/\1/p' "$state/config/install.json" | head -n 1)"
    # Not the desktop app's runtime link (<state>/app/node): that binary is Node only inside the app.
    case "$recorded" in "$state/app/node" | */app/node) recorded= ;; esac
    if node_ok "$recorded"; then node="$recorded" node_from="the one this install runs on"; fi
  fi
  if [ -z "$node" ] && command -v node >/dev/null 2>&1; then
    path_node="$(command -v node)"
    if node_ok "$path_node"; then node="$path_node" node_from="on your PATH"; fi
  fi
  node_dir="$state/node-runtime/v$NODE_VERSION"
  node_file='' node_sum='' node_url=''
  if [ -z "$node" ]; then
    if node_ok "$node_dir/bin/node"; then
      node="$node_dir/bin/node" node_from="OpenBots' own"
    else
      node_file="node-v$NODE_VERSION-$os-$arch"
      site="$node_site"
      if [ "$os-$arch" = linux-x64 ] && [ -n "$libc" ] && ! version_ge "$libc" 2.28; then
        node_file="$node_file-glibc-217" site="$node_site_217"
      elif [ "$os" = linux ] && [ -n "$libc" ] && ! version_ge "$libc" 2.28; then
        fail "this Linux's glibc $libc is older than 2.28 and there is no Node build for it on $arch: install Node $NODE_MIN or newer yourself, then run this again"
      fi
      case "$node_file" in
        *-glibc-217) node_sum="$NODE_SHA256_linux_x64_glibc_217" ;;
        *-linux-x64) node_sum="$NODE_SHA256_linux_x64" ;;
        *-linux-arm64) node_sum="$NODE_SHA256_linux_arm64" ;;
        *-darwin-arm64) node_sum="$NODE_SHA256_darwin_arm64" ;;
      esac
      node_url="$site/$node_file.tar.gz"
      node="$node_dir/bin/node" node_from="OpenBots' own, downloaded"
    fi
  fi

  tgz="openbots-$version.tgz"
  base="$web/releases/download/v$version"
  # Whether this run ends in `openbots setup` (which prints the PATH line itself).
  ran_setup=false
  if [ -z "$installed" ]; then
    if "$setup"; then then_run="openbots setup: it installs this release, then sets it up" ran_setup=true
    else then_run="install the command only (--no-setup)"; fi
  elif [ "$installed" = "$version" ]; then
    if "$setup"; then then_run="openbots setup: $version is installed already, so it checks and repairs" ran_setup=true
    else then_run="nothing: $version is installed already"; fi
  else
    then_run="openbots update: $installed is installed"
  fi

  if "$dry_run"; then
    printf 'OpenBots %s for %s-%s%s (%s). --dry-run: nothing is written.\n' "$version" "$os" "$arch" "${libc:+, glibc $libc}" "$why"
    if [ "$installed" != "$version" ]; then
      printf '  download  %s/%s\n' "$base" "$tgz"
      printf '            %s/SHA256SUMS (checked before anything is unpacked)\n' "$base"
    fi
    if [ -n "$node_url" ]; then
      printf '  node      %s %s from %s (sha256 %s) into %s\n' "$NODE_VERSION" "$node_from" "$node_url" "$node_sum" "$(short "$node_dir")"
    else
      printf '  node      %s (%s, %s)\n' "$(short "$node")" "$(node_version "$node")" "$node_from"
    fi
    [ -z "$wsl" ] || printf '  windows   WSL 2%s: opens in your Windows browser\n' "${wsl_distro:+ ($wsl_distro)}"
    printf '  state     %s\n' "$(short "$state")"
    printf '  command   %s\n' "$(short "$bin_dir/openbots")"
    printf '  then      %s\n' "$then_run"
    return
  fi

  # Staging: a private folder in the state dir, removed whatever happens.
  made_state=false
  [ -d "$state" ] || made_state=true
  umask 077
  mkdir -p "$state"
  staging="$(mktemp -d "$state/.install-XXXXXX")"
  trap cleanup EXIT
  trap interrupted INT
  trap 'exit 143' TERM

  if [ "$installed" = "$version" ]; then
    printf '%sOpenBots %s%s is installed in %s: checking it\n' "$bold" "$version" "$reset" "$(short "$state")"
    wsl_line
  else
    if [ -n "$installed" ]; then
      printf '%sUpdating OpenBots %s -> %s%s in %s\n' "$bold" "$installed" "$version" "$reset" "$(short "$state")"
    else
      printf '%sInstalling OpenBots %s%s (%s-%s) into %s\n' "$bold" "$version" "$reset" "$os" "$arch" "$(short "$state")"
    fi
    wsl_line
    fetch_status=0
    fetch "$base/SHA256SUMS" "$staging/SHA256SUMS" || fetch_status=$?
    [ "$fetch_status" -ne 44 ] || fail "OpenBots $version has no release: see $web/releases"
    [ "$fetch_status" -eq 0 ] || fail "couldn't download the release's SHA256SUMS: check your connection, then run this again"
    expected="$(listed_sum "$staging/SHA256SUMS" "$tgz")"
    [ -n "$expected" ] || fail "the release's SHA256SUMS lists no $tgz: nothing was installed"
    fetch "$base/$tgz" "$staging/$tgz" "" progress || fail "couldn't download $tgz: check your connection, then run this again"
    actual="$(checksum "$staging/$tgz")"
    [ "$actual" = "$expected" ] || fail "$tgz doesn't match the release's SHA256SUMS (sha256 $actual): nothing was installed. Run this again; if it keeps happening, tell us at $web/issues"
    printf '  checked %s against the release'"'"'s SHA256SUMS\n' "$tgz"
  fi

  # The private Node: downloaded, checked against the pinned sha256, unpacked, then moved in.
  if [ -n "$node_url" ]; then
    fetch "$node_url" "$staging/$node_file.tar.gz" "" progress || fail "couldn't download Node $NODE_VERSION from $node_url: install Node $NODE_MIN or newer yourself, then run this again"
    actual="$(checksum "$staging/$node_file.tar.gz")"
    [ "$actual" = "$node_sum" ] || fail "the Node download doesn't match its pinned sha256 (got $actual): nothing was installed. Run this again"
    mkdir "$staging/node"
    tar -xzf "$staging/$node_file.tar.gz" -C "$staging/node" || fail "couldn't unpack $node_file.tar.gz"
    rm -f "$staging/$node_file.tar.gz"
    if ! node_ok "$staging/node/$node_file/bin/node"; then
      # A minimal Linux (a container, a fresh server image) often lacks the one library Node needs beyond libc.
      if [ "$os" = linux ] && "$staging/node/$node_file/bin/node" --version 2>&1 | grep -q libatomic; then
        fail "Node needs the libatomic library, which this computer doesn't have: install it (Debian and Ubuntu: apt install libatomic1; Fedora: dnf install libatomic), then run this again"
      fi
      fail "the downloaded Node $NODE_VERSION doesn't run on this computer: install Node $NODE_MIN or newer yourself, then run this again"
    fi
    mkdir -p "$state/node-runtime"
    rm -rf "$node_dir"
    mv "$staging/node/$node_file" "$node_dir"
    printf '  Node %s for OpenBots: checked and put in %s\n' "$NODE_VERSION" "$(short "$node_dir")"
  fi

  export OPEN_BOTS_HOME="$state"
  rc=0
  if [ -z "$installed" ]; then
    mkdir "$staging/unpacked"
    tar -xzf "$staging/$tgz" -C "$staging/unpacked" || fail "couldn't unpack $tgz"
    launcher="$staging/unpacked/package/bin/openbots.mjs"
    [ -f "$launcher" ] || fail "$tgz isn't an OpenBots release: nothing was installed"
    if "$setup"; then
      # The package installs itself into <state>/app/versions/<v>, writes the command and hands
      # over to its own setup (setup.mjs installSelf).
      run_handed "$node" "$launcher" setup --bin-dir "$bin_dir" ${yes_flag:+"$yes_flag"} "$@" || rc=$?
    else
      # Only the install half of setup, by the package's own code.
      # shellcheck disable=SC2016 # JavaScript, not shell
      run_handed "$node" --input-type=module -e '
        const [dir, binDir] = process.argv.slice(1);
        const { pathToFileURL } = await import("node:url");
        const { resolveLayout } = await import(pathToFileURL(`${dir}/src/paths.mjs`).href);
        const { installSelf } = await import(pathToFileURL(`${dir}/src/setup.mjs`).href);
        const version = JSON.parse((await import("node:fs")).readFileSync(`${dir}/package.json`, "utf8")).version;
        await installSelf({ layout: resolveLayout({ dev: false }), version, binDir, decide: async (_q, yes) => yes });
      ' "$staging/unpacked/package" "$bin_dir" || rc=$?
      # Its next step is said last, after the PATH line below: that command only runs once the PATH has it.
      # shellcheck disable=SC2016 # backticks for people to read
      [ "$rc" -ne 0 ] || { printf 'OpenBots %s is installed.\n' "$version"; then_say='Then run `openbots setup` to set it up.'; }
    fi
  elif [ "$installed" = "$version" ]; then
    if "$setup"; then
      run_handed "$node" "$state/app/current/bin/openbots.mjs" setup --bin-dir "$bin_dir" ${yes_flag:+"$yes_flag"} "$@" || rc=$?
    else
      printf 'OpenBots %s is installed already: nothing changed.\n' "$version"
    fi
  else
    # The installed launcher's own update: its checks, the restart question and the rollback.
    run_handed "$node" "$state/app/current/bin/openbots.mjs" update "$staging/$tgz" --sha256 "$expected" ${yes_flag:+"$yes_flag"} "$@" || rc=$?
  fi
  [ "$rc" -eq 0 ] || exit "$rc"
  then_say="${then_say:-}"

  # The PATH line, never written for you (setup prints the same one in its Next list).
  if ! "$ran_setup"; then
    # shellcheck disable=SC2016 # the line to paste, $PATH unexpanded
    case ":$PATH:" in
      *":$bin_dir:"* | *":$bin_dir/:"*) ;;
      *)
        # The sentence setup prints, for this $SHELL on this system (src/pathAdvice.mjs: a Mac's bash
        # reads ~/.bash_profile, never ~/.bashrc), from the release just installed.
        # shellcheck disable=SC2016 # JavaScript, not shell
        advice="$("$node" --input-type=module -e '
          const [dir, binDir] = process.argv.slice(1);
          const { pathToFileURL } = await import("node:url");
          const { pathAdvice } = await import(pathToFileURL(`${dir}/src/pathAdvice.mjs`).href);
          process.stdout.write(pathAdvice(binDir));
        ' "$state/app/current" "$bin_dir" 2>/dev/null)" || advice=
        if [ -n "$advice" ]; then
          printf '  %s.\n' "$advice"
        else
          # A folder in the home is pasted as $HOME/..., as the README shows: it works in any startup file.
          case "$bin_dir" in
            "$HOME"/*) pasted='$HOME/'"${bin_dir#"$HOME"/}" ;;
            *) pasted=$bin_dir ;;
          esac
          printf '  %s is not on your PATH yet. Add this line to your shell'"'"'s startup file (~/.bashrc or ~/.zshrc), then open a new terminal:\n    export PATH="%s:$PATH"\n' "$(short "$bin_dir")" "$pasted"
        fi
        ;;
    esac
  fi
  [ -z "$then_say" ] || printf '%s\n' "$then_say"
}

# The desktop app: the release's build for this computer, checked, then put in place. It carries
# its own runtime and launcher, so it needs no Node.
install_app() {
  asset="$(app_file "$version")"
  if [ "$os" = darwin ]; then
    target_dir="$HOME/Applications"
    target="$target_dir/OpenBots.app"
  else
    target_dir="$(absolute "${XDG_DATA_HOME:-$HOME/.local/share}")/openbots"
    check_dir "the app's folder (XDG_DATA_HOME)" "$target_dir"
    target="$target_dir/OpenBots.AppImage"
  fi
  base="$web/releases/download/v$version"
  if "$dry_run"; then
    printf 'OpenBots %s desktop app for %s-%s (%s). --dry-run: nothing is written.\n' "$version" "$os" "$arch" "$why"
    printf '  download  %s/%s\n' "$base" "$asset"
    printf '            %s/SHA256SUMS (checked before it is unpacked or run)\n' "$base"
    printf '  app       %s\n' "$(short "$target")"
    return
  fi
  umask 022
  mkdir -p "$target_dir"
  # Staged beside the target, so it is moved into place on the same disk.
  staging="$(mktemp -d "$target_dir/.openbots-install-XXXXXX")"
  made_state=false
  trap cleanup EXIT
  trap interrupted INT
  trap 'exit 143' TERM
  printf '%sInstalling the OpenBots %s app%s into %s\n' "$bold" "$version" "$reset" "$(short "$target")"
  fetch_status=0
  fetch "$base/SHA256SUMS" "$staging/SHA256SUMS" || fetch_status=$?
  [ "$fetch_status" -ne 44 ] || fail "OpenBots $version has no release: see $web/releases"
  [ "$fetch_status" -eq 0 ] || fail "couldn't download the release's SHA256SUMS: check your connection, then run this again"
  expected="$(listed_sum "$staging/SHA256SUMS" "$asset")"
  [ -n "$expected" ] || fail "OpenBots $version has no desktop app for $os-$arch ($asset): install the command instead (without --app)"
  fetch "$base/$asset" "$staging/$asset" "" progress || fail "couldn't download $asset: check your connection, then run this again"
  actual="$(checksum "$staging/$asset")"
  [ "$actual" = "$expected" ] || fail "$asset doesn't match the release's SHA256SUMS (sha256 $actual): nothing was installed. Run this again"
  printf '  checked %s against the release'"'"'s SHA256SUMS\n' "$asset"
  if [ "$os" = darwin ]; then
    mkdir "$staging/unpacked"
    if command -v ditto >/dev/null 2>&1; then ditto -x -k "$staging/$asset" "$staging/unpacked"
    else unzip -q "$staging/$asset" -d "$staging/unpacked"; fi
    [ -d "$staging/unpacked/OpenBots.app" ] || fail "$asset holds no OpenBots.app: nothing was installed"
    # The old app stays until the new one is in place. A file curl or wget downloads carries no
    # quarantine flag, so this unsigned app opens without Gatekeeper's "can't be opened" prompt:
    # the reason this mode exists.
    if [ -e "$target" ]; then mv "$target" "$staging/previous.app"; fi
    if ! mv "$staging/unpacked/OpenBots.app" "$target"; then
      [ ! -e "$staging/previous.app" ] || mv "$staging/previous.app" "$target"
      fail "couldn't put OpenBots.app in $(short "$target_dir"): nothing changed"
    fi
    printf 'OpenBots %s is in %s.\n' "$version" "$(short "$target")"
    if "$setup"; then open "$target"; fi
  else
    chmod 755 "$staging/$asset"
    mv -f "$staging/$asset" "$target"
    printf 'OpenBots %s is at %s. Start it with: %s\n' "$version" "$(short "$target")" "$target"
    printf '  (it adds itself to your apps menu on its first start; without FUSE, add --appimage-extract-and-run)\n'
    if "$setup" && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
      nohup "$target" >/dev/null 2>&1 </dev/null &
    fi
  fi
}

main "$@"
