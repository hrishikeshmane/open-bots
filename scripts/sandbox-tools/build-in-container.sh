#!/bin/sh
# Runs INSIDE the pinned Alpine builder (scripts/sandbox-tools/build.mjs starts it; never run it on
# a host: it installs packages with apk). Builds bubblewrap and socat as static-pie binaries
# against musl from the tarballs build.mjs already checked by sha256 (mounted read-only at /src),
# and writes to /out: bwrap, socat, builder.json (what the build ran with), owned by the host user.
#
# Inputs (environment, from sources.json): BWRAP_TARBALL BWRAP_VERSION SOCAT_TARBALL SOCAT_VERSION
# APK_PACKAGES PIN_CFLAGS PIN_LDFLAGS BWRAP_MESON SOCAT_CONFIGURE SOURCE_DATE_EPOCH HOST_UID
# HOST_GID JOBS.
set -eu

say() { printf '[sandbox-tools:container] %s\n' "$*" >&2; }

# shellcheck disable=SC2086 # APK_PACKAGES is a list of name=version words
apk add --no-cache --quiet $APK_PACKAGES

export SOURCE_DATE_EPOCH
export CFLAGS="$PIN_CFLAGS"
export LDFLAGS="$PIN_LDFLAGS"
export TZ=UTC LC_ALL=C

mkdir -p /build
cd /build
tar -xJf "/src/$BWRAP_TARBALL"
tar -xzf "/src/$SOCAT_TARBALL"
# Files from the tarballs get one fixed mtime, so nothing the build stamps can vary with the clock.
find /build -exec touch -h -d "@$SOURCE_DATE_EPOCH" {} +

say "bubblewrap $BWRAP_VERSION"
cd "/build/bubblewrap-$BWRAP_VERSION"
# shellcheck disable=SC2086 # BWRAP_MESON is a list of options
$BWRAP_MESON -Dc_link_args="$LDFLAGS" _build >/build/bwrap-setup.log 2>&1 || { cat /build/bwrap-setup.log >&2; exit 1; }
meson compile -C _build -j "$JOBS" >/build/bwrap-compile.log 2>&1 || { cat /build/bwrap-compile.log >&2; exit 1; }

say "socat $SOCAT_VERSION"
cd "/build/socat-$SOCAT_VERSION"
# -Wno-int-conversion as Alpine's own socat build passes it (gcc 14 and later make that warning an
# error). Alpine's one-line if_ether.h patch isn't needed for this build: it compiles without it.
# shellcheck disable=SC2086 # SOCAT_CONFIGURE is a list of options
$SOCAT_CONFIGURE CFLAGS="$CFLAGS -Wno-int-conversion" LDFLAGS="$LDFLAGS" >/build/socat-configure.log 2>&1 || { cat /build/socat-configure.log >&2; exit 1; }
make -j "$JOBS" socat >/build/socat-make.log 2>&1 || { tail -50 /build/socat-make.log >&2; exit 1; }

strip --strip-all -o /out/bwrap "/build/bubblewrap-$BWRAP_VERSION/_build/bwrap"
strip --strip-all -o /out/socat "/build/socat-$SOCAT_VERSION/socat"
chmod 0755 /out/bwrap /out/socat

# Static: no program interpreter, no shared libraries.
for tool in bwrap socat; do
  if readelf -lW "/out/$tool" | grep -q 'Requesting program interpreter'; then say "$tool is not static"; exit 1; fi
  if readelf -dW "/out/$tool" | grep -q '(NEEDED)'; then say "$tool needs shared libraries"; exit 1; fi
done

{
  printf '{\n'
  printf '  "alpine": "%s",\n' "$(cat /etc/alpine-release)"
  printf '  "gcc": "%s",\n' "$(gcc --version | head -n 1)"
  printf '  "musl": "%s",\n' "$(apk info -v 2>/dev/null | grep '^musl-[0-9]' | head -n 1)"
  printf '  "meson": "%s",\n' "$(meson --version)"
  printf '  "elf": { "bwrap": "%s", "socat": "%s" },\n' "$(readelf -hW /out/bwrap | sed -n 's/^ *Type: *//p' | head -n 1)" "$(readelf -hW /out/socat | sed -n 's/^ *Type: *//p' | head -n 1)"
  printf '  "installed": ['
  apk info -v 2>/dev/null | sort | awk 'BEGIN { first = 1 } { printf "%s\"%s\"", (first ? "" : ", "), $0; first = 0 }'
  printf ']\n}\n'
} >/out/builder.json

chown "$HOST_UID:$HOST_GID" /out/bwrap /out/socat /out/builder.json
say "done"
