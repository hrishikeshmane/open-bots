#!/bin/sh
# Screenshots of mockup.html, every screen in dark and light at 1440x900 and the phone ones at 390x844.
#   sh docs/design/shell/shots.sh OUT_DIR [screen ...]
set -eu
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
out=${1:?usage: shots.sh OUT_DIR [screen ...]}
shift
mkdir -p "$out"
desktop="chat details computer browser advanced subpage picker avatar account settings home"
phone="chat details advanced picker account settings home"
[ $# -gt 0 ] && desktop="$*" && phone="$*"
shot() { # view width height screen theme
  flag=""; [ "$5" = dark ] && flag="--dark"
  node "$repo/scripts/qa/browser.mjs" --url "file://$here/mockup.html?view=$1&screen=$4&theme=$5&shot=1${DATA:+&data=$DATA}" \
    --width "$2" --height "$3" $flag --eval "new Promise(r => setTimeout(r, 400))" \
    --screenshot "$out/$4-$2-$5${DATA:+-$DATA}.png" >/dev/null
  echo "$out/$4-$2-$5${DATA:+-$DATA}.png"
}
for theme in dark light; do
  for s in $desktop; do shot desktop 1440 900 "$s" "$theme"; done
  for s in $phone; do case " chat details advanced picker account settings home " in *" $s "*) shot phone 390 844 "$s" "$theme";; esac; done
done
