#!/bin/sh
# OpenBots: let OpenBots' own sandbox tool run on a Linux whose AppArmor keeps programs from making
# user namespaces (Ubuntu 23.10 and later: kernel.apparmor_restrict_unprivileged_userns = 1).
# You run it, with sudo; OpenBots never runs sudo. It does two things:
#   1. copies OpenBots' pinned bwrap and socat from this package into /usr/local/libexec/openbots,
#      owned by root, and checks each copy against the sha256 pinned below (else nothing changes);
#   2. writes the AppArmor profile openbots-bwrap into /etc/apparmor.d and loads it. That copy of
#      bwrap, and no other program, may set up its sandbox; every command it starts (your Bots')
#      runs with no capabilities, as Ubuntu's own unprivileged_userns rule gives any program.
# The restriction stays on for everything else; no setting changes. Undo: sudo sh <this file> --remove
# With --copy-only it does the first alone: for a Linux where nothing keeps that copy from making its
# sandbox, but whose own bwrap is older than 0.12.0 (CVE-2026-87766) and would run in its place.
# No profile is written, and one this script wrote before is taken out: it would hold the copy back.
# The pins equal apps/openbots/src/prebuiltTools.mjs PREBUILT_SANDBOX_TOOLS.x64 (a test checks).
set -eu

DIR=/usr/local/libexec/openbots
PROFILE=/etc/apparmor.d/openbots-bwrap
BWRAP_SHA256=e6761302a3a52ec86d19d789661f25cfed160efc98104675a90019e764ba41e7
SOCAT_SHA256=f88ac9b8a508fa8cf1d202c6a2abddaac90ab384492d2a87603a46289536dc63

say() { printf 'openbots: %s\n' "$*"; }
die() {
  printf 'openbots: %s\n' "$*" >&2
  exit 1
}

[ "$(id -u)" -eq 0 ] || die "run it with sudo: sudo sh $0"

remove_profile() {
  if [ -f "$PROFILE" ]; then
    apparmor_parser -R "$PROFILE" 2>/dev/null || :
    rm -f "$PROFILE"
  fi
}

copy_only=no
if [ "${1:-}" = "--remove" ]; then
  remove_profile
  rm -f "$DIR/bwrap" "$DIR/socat" "$DIR/.bwrap.new" "$DIR/.socat.new"
  rmdir "$DIR" 2>/dev/null || :
  say "removed $DIR and the AppArmor profile openbots-bwrap"
  exit 0
fi
if [ "${1:-}" = "--copy-only" ]; then
  copy_only=yes
  shift
fi
[ "$#" -eq 0 ] || die "usage: sudo sh $0 [--copy-only | --remove]"

[ "$(uname -s) $(uname -m)" = "Linux x86_64" ] || die "OpenBots' prebuilt sandbox tools are for Linux x64 only: see docs/guide/sandbox-without-root.md"
if [ "$copy_only" = no ]; then
  command -v apparmor_parser >/dev/null 2>&1 || die "this computer has no apparmor_parser, so it does not need this step"
  [ -d /etc/apparmor.d ] || die "this computer has no /etc/apparmor.d, so it does not need this step"
fi

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
tools="$here/../../../sandbox-tools/linux-x64"

umask 022
install -d -o root -g root -m 0755 "$DIR"
for tool in bwrap socat; do
  install -o root -g root -m 0755 "$tools/$tool" "$DIR/.$tool.new"
done
for tool in bwrap socat; do
  if [ "$tool" = bwrap ]; then want=$BWRAP_SHA256; else want=$SOCAT_SHA256; fi
  got=$(sha256sum "$DIR/.$tool.new" | cut -d ' ' -f 1)
  if [ "$got" != "$want" ]; then
    rm -f "$DIR/.bwrap.new" "$DIR/.socat.new"
    die "$tools/$tool is not OpenBots' pinned $tool (sha256 $got): nothing changed"
  fi
done
mv -f "$DIR/.bwrap.new" "$DIR/bwrap"
mv -f "$DIR/.socat.new" "$DIR/socat"

if [ "$copy_only" = yes ]; then
  remove_profile
  say "done: OpenBots' own sandbox tool is in $DIR, ahead of this computer's. Now run: openbots setup"
  exit 0
fi

cat > "$PROFILE.new" <<'PROFILE_END'
# OpenBots' sandbox tool, written by OpenBots' apparmor-setup.sh (undo: sudo sh apparmor-setup.sh --remove).
# bwrap in /usr/local/libexec/openbots (root's, pinned by sha256) may set up its sandbox. What it
# starts is stacked with openbots-sandboxed: the rules of Ubuntu's own unprivileged_userns profile
# (24.04), line for line, with one difference, its flags: attach_disconnected, so a socket bound in
# from outside the sandbox can be reached (bwrap's mounts make such paths look disconnected, and
# unprivileged_userns then refuses the connect Claude Code's network proxy needs).
abi <abi/4.0>,
include <tunables/global>

profile openbots-bwrap /usr/local/libexec/openbots/bwrap flags=(attach_disconnected,mediate_deleted) {
  allow capability,
  allow file rwlkm /{**,},
  allow network,
  allow unix,
  allow ptrace,
  allow signal,
  allow mqueue,
  allow io_uring,
  allow userns,
  allow mount,
  allow umount,
  allow pivot_root,
  allow dbus,
  allow pix /** -> &openbots-sandboxed,

  include if exists <local/openbots-bwrap>
}

profile openbots-sandboxed flags=(attach_disconnected,mediate_deleted) {
  audit deny capability,
  audit deny change_profile,
  allow network,
  allow signal,
  allow dbus,
  allow file rwlkm /**,
  allow unix,
  allow mqueue,
  allow ptrace,
  allow userns,
  allow pix /** -> &openbots-sandboxed,

  include if exists <local/openbots-sandboxed>
}
PROFILE_END
chown root:root "$PROFILE.new"
chmod 0644 "$PROFILE.new"
mv -f "$PROFILE.new" "$PROFILE"
if ! apparmor_parser -r "$PROFILE"; then
  rm -f "$PROFILE"
  die "AppArmor did not take the profile (above); nothing else was changed, and $DIR stays until --remove"
fi
say "done: OpenBots' sandbox tool may run here. Now run: openbots setup"
