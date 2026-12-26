# The sandbox on a host without root

Bots run their shell commands inside a sandbox built from two small tools,
[bubblewrap](https://github.com/containers/bubblewrap) (`bwrap`) and `socat`. On Linux x64 setup
puts OpenBots' own copies in place by itself, so most people never need this page. Your distro's
packages work too, but only with bubblewrap 0.12.0 or newer. Debian 12 and Ubuntu 20.04 to 26.04 have
an older one: don't install it there, because your Bots' commands are then refused
([why](troubleshooting.md#the-sandbox-tool-claude-code-runs-has-a-known-flaw)).

None of this needs root (Amazon Linux 2 has no bubblewrap package at all, for example). This works wherever unprivileged user namespaces do. Check first:

```sh
unshare -Urn true && echo userns-ok
```

If that prints `userns-ok`, go on. On Ubuntu 23.10 and later it fails with "write failed
/proc/self/uid_map" because AppArmor restricts user namespaces. Setup prints a step for it that needs root once, but
Bots' commands still don't run there after it
([Ubuntu: AppArmor blocks the sandbox](troubleshooting.md#ubuntu-apparmor-blocks-the-sandbox)).
If it fails anywhere else, the sandbox can't run on this host. Bots then
don't start until you opt out of the sandbox in **Settings › Computer › Sandbox and tools › Sandbox**, and connected apps stay
read-only (see [Safety](safety.md)).

## 1. Use OpenBots' prebuilt tools

OpenBots has a prebuilt bubblewrap 0.13.1 and socat 1.8.1.3 for x86_64 Linux. Both are static
binaries, so they don't depend on your C library and run on any x86_64 distro, old or new.

They come inside the OpenBots package (`sandbox-tools/linux-x64/`: the two binaries, the build's
manifest and its `SHA256SUMS`), so nothing is downloaded for them. `openbots setup` puts them in
place by itself when the sandbox check fails, without a question, and the web app's setup shows
the same command:

```sh
openbots tools install
```

From a terminal, `install` then also downloads the browser a Bot's computer uses
([A Bot's own browser](computer.md)). If OpenBots is already running, the Bots get the new tools
on their `PATH` within 30 seconds, with no restart.

`--from` takes another copy instead: a directory `scripts/sandbox-tools/build.mjs` wrote, a
`file://` URL of one, or an `https://` URL that serves the same files. To make one yourself on any
x86_64 Linux machine with Docker or Podman, from an OpenBots checkout:

```sh
node scripts/sandbox-tools/build.mjs --out ~/openbots-tools
openbots tools install --from ~/openbots-tools
```

That takes about 30 seconds. The build runs in a container and installs nothing on the machine.

`install` takes the tools, the package's own copy too, only when their sha256 matches the hashes
pinned in this OpenBots release. A rebuild from the same sources usually gives the same bytes (see "How they're built"),
so a directory you built yourself passes. A different or altered binary is refused, and nothing
changes. `install` also tries them where they were downloaded before it replaces anything, and
puts your previous tools back if they fail once in place. If no tools are recorded and your
system's own bwrap (0.12.0 or newer) and socat pass the sandbox check, `install` leaves them in
use and installs nothing (`--force` installs the prebuilt ones anyway).

Tools you recorded before, with a bwrap older than 0.12.0 (this guide used to build 0.11.0), have a
known flaw (below), so OpenBots leaves them out. Bots can't start then, unless your system's own bwrap
is 0.12.0 or newer (they use that one): `openbots tools status` says "Your sandbox tool has a known flaw; run `openbots tools
install`", and Set up says Bots can't start because of it. `openbots tools install` replaces them.

`openbots tools status` shows which tools the Bots' sandbox would use and what's wrong with them.

### Where they run

The prebuilt tools were checked on Amazon Linux 2 (glibc 2.26, the host they were built on, with
OpenBots' full offline sandbox check), and in containers of Amazon Linux 2023 (glibc 2.34),
Ubuntu 20.04 (glibc 2.31), Ubuntu 24.04 (glibc 2.39), Debian 12 (glibc 2.36) and Alpine 3.24 (musl)
on that host's kernel. In each one, a command ran in a sandbox of its own and socat relayed. Being static, they don't need
any particular glibc. They do need what every bubblewrap needs: a kernel that allows unprivileged
user namespaces (the check above). There's no arm64 build yet: on arm64 (and on any other architecture) `openbots tools install` and
setup say so and point here; build them by hand (§2).

### How they're built

`scripts/sandbox-tools/build.mjs` reads `scripts/sandbox-tools/sources.json`, which holds:

- the source tarballs, by URL, size and sha256, downloaded over https. Each hash also matches two
  or three other records of the same file: the bubblewrap release notes, Debian's and Fedora's
  package sources, and Alpine's and Fedora's for socat;
- the build image, Alpine 3.24.2, by its digest, and the packages it installs, by name. Alpine
  replaces a release's packages when it patches them, so exact versions would stop building; the
  build records the versions it got instead;
- the compiler flags, the build options and a fixed timestamp.

The script checks each tarball's sha256 before anything reads it. It builds both tools
static-pie against musl, strips them, and checks that neither has a program interpreter or a shared
library. Beside the binaries it writes `sandbox-tools-build.json`: their sha256s and versions, the
sources with their URLs and hashes, the image and every package in it with its version, the flags,
the OpenBots commit, the host and the timings. It also writes `SHA256SUMS`. `--twice` builds again
in a fresh container and fails unless both builds are byte for byte the same. Measured on an Amazon
Linux 2 host: about 29 s per build, 32 s in all with the downloads. Five builds there over
two days gave identical binaries.

`sandbox-tools-build.json` is self-reported: it says what the build script did, and nothing but
that script vouches for it. Read it as provenance, not proof. What OpenBots trusts is the sha256 of
each binary pinned in its own release (`apps/openbots/src/prebuiltTools.mjs`), and `install`
checks every byte against that.

### When the bytes change

A new Alpine package (a compiler patch, say) or a source bump changes the binaries, and then
`install` refuses a fresh build. The build says so ("these are NOT the bytes this checkout's
launcher pins") and exits 3. The maintainer's step is: rebuild with `--twice`, compare the new
`sandbox-tools-build.json` with the old one to see why the bytes changed (`packagesInstalled`,
`sources`), check the new binaries (the trials, `npm run verify:bots-offline -- --tools <dir>`),
then update the pin's sha256, size and version in `prebuiltTools.mjs`, in the same commit as any
`sources.json` change.

bubblewrap is 0.13.1 because 0.12.0 fixed
[CVE-2026-87766](https://github.com/containers/bubblewrap/security/advisories/GHSA-pxhw-h44j-8pfx)
(files bubblewrap creates while it sets up a sandbox could follow a symlink out of it, and a Bot can
put symlinks in its own folder), and 0.13.0 fixed the musl build. If you build bubblewrap yourself,
use 0.12.0 or newer.

## 2. Or build them by hand

Without Docker or Podman, build bubblewrap yourself and take socat from your distro's package.
This is what the commands look like on Amazon Linux 2. Build anywhere (here `~/openbots-tools`):

```sh
mkdir -p ~/openbots-tools && cd ~/openbots-tools

# socat, from your distro's own package (no install, no root):
yumdownloader socat            # or: dnf download socat   (Debian/Ubuntu: apt-get download socat)
rpm -K socat-*.rpm             # the signature           (Debian/Ubuntu: dpkg-deb -x socat_*.deb .)
rpm2cpio socat-*.rpm | cpio -idm ./usr/bin/socat

# bubblewrap 0.12.0 or newer: your distro's package the same way if it has one, else build it
# (Amazon Linux 2 has none). The tarball must match this sha256 (the GitHub release's, and the same
# in Debian's bubblewrap_0.13.1-1.dsc). It needs gcc and the libcap headers:
curl -LO https://github.com/containers/bubblewrap/releases/download/v0.13.1/bubblewrap-0.13.1.tar.xz
echo "0e85c8702248b8dd64144f594147553650cdd0e4c951690345faace79c217c4d  bubblewrap-0.13.1.tar.xz" | sha256sum -c
yumdownloader libcap-devel && rpm2cpio libcap-devel-*.rpm | cpio -idm
sed -i "s|^prefix=.*|prefix=$PWD/usr|; s|^libdir=.*|libdir=\${prefix}/lib64|; s|^includedir=.*|includedir=\${prefix}/include|" usr/lib64/pkgconfig/libcap.pc
ln -sf /usr/lib64/libcap.so.2 usr/lib64/libcap.so
python3 -m venv venv && venv/bin/pip install meson ninja
tar -xJf bubblewrap-0.13.1.tar.xz
(cd bubblewrap-0.13.1 && PATH="$PWD/../venv/bin:$PATH" PKG_CONFIG_PATH="$PWD/../usr/lib64/pkgconfig" \
  CFLAGS="-O2 -fstack-protector-strong -D_FORTIFY_SOURCE=2" LDFLAGS="-Wl,-z,relro -Wl,-z,now" \
  sh -c 'meson setup build -Dselinux=disabled -Dman=disabled -Dtests=false && meson compile -C build')
```

That took 16 seconds on an Amazon Linux 2 host. The result links only `libcap.so.2` and
glibc. Then hand both tools to OpenBots:

```sh
openbots tools record --bwrap ~/openbots-tools/bubblewrap-0.13.1/build/bwrap --socat ~/openbots-tools/usr/bin/socat
```

If OpenBots is already running, the Bots get them within 30 seconds, with no restart.

## What `install` and `record` do

The launcher copies the tools into `~/.openbots/tools/bin/`, records their sha256 in
`~/.openbots/tools/sandbox-tools.json`, sets the modes the checks want (`0555`) and checks them.
`~/openbots-tools` (under 1 MB for the prebuilt tools, about 27 MB after a build by hand) can go
after that.

The manifest is `{ "bin": { "bwrap": { "sha256": "…" }, "socat": { "sha256": "…" } } }`, plus each
tool's version and where it came from. After `install` it also says which prebuilt build they are
(`prebuilt`: the pinned hashes, the sources, the build image and the build's commit). The launcher
checks the hashes on every probe: a swapped binary takes the tools dir off the Bots' `PATH`, and the
sandbox reads as missing.

`openbots tools status`, `install`, `record` and the **Sandbox** check (Set up, Diagnostics) also try both
tools:

- a command inside bwrap must answer from its own PID and mount namespaces (a hidden path stays
  hidden, and the read-only root refuses a write);
- the launcher checks from outside that a process holding the trial's stdin and stdout is in pid,
  mount, network and user namespaces of its own;
- socat must relay bytes through a Unix socket.

That catches a wrong or broken binary. One that only exits 0 (`/bin/true`), runs the command
unsandboxed, or only prints the right answers fails, and Set up says so. It can't defeat a
binary built to fool it. The sha256 pin is the real guard: for the prebuilt tools it's in the
OpenBots release, and for tools you record, it's why you check the tarball's hash before you build.

If a tool fails its trial, `install` or `record` says so. Build or extract that tool again and
record it again.
