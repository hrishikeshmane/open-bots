#!/bin/sh
# Screenshots of tasks.html: full, empty and worst case, dark and light, 1440x900 and 390x844.
#   sh docs/design/tasks-shots.sh OUT_DIR
set -eu
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
out=${1:?usage: tasks-shots.sh OUT_DIR}
mkdir -p "$out"
for theme in dark light; do
  for data in full empty worst; do
    flag=""; [ "$theme" = dark ] && flag="--dark"
    node "$repo/scripts/qa/browser.mjs" --url "file://$here/tasks.html?view=desktop&data=$data&theme=$theme" --width 1440 --height 900 $flag --eval "new Promise(r => setTimeout(r, 300))" --screenshot "$out/mock-$data-1440-$theme.png" >/dev/null
    node "$repo/scripts/qa/browser.mjs" --url "file://$here/tasks.html?view=phone&data=$data&theme=$theme" --width 390 --height 844 $flag --eval "new Promise(r => setTimeout(r, 300))" --screenshot "$out/mock-$data-390-$theme.png" >/dev/null
    echo "$out/mock-$data-*-$theme.png"
  done
done
