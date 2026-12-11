#!/bin/sh
# Screenshots of settings-plus.html: the four pages in dark and light at 1440x900 and 390x844, the two
# new palettes, the chat at each width, and the break-ui states.
#   sh docs/design/shell/settings-plus-shots.sh OUT_DIR [name ...]   (names: see the cases below)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
out=${1:?usage: settings-plus-shots.sh OUT_DIR [name ...]}
shift
mkdir -p "$out"
only=" $* "
shot() { # name width height query
  [ "$only" = "  " ] || case "$only" in *" $1 "*) ;; *) return 0;; esac
  dark=""; case "$4" in *theme=dark*|*theme=black*) dark="--dark";; esac
  node "$repo/scripts/qa/browser.mjs" --url "file://$here/settings-plus.html?shot=1&$4" \
    --width "$2" --height "$3" $dark --eval "new Promise(r => setTimeout(r, 400))" \
    --screenshot "$out/$1.png" >/dev/null
  echo "$out/$1.png"
}
for theme in dark light; do
  for page in general notifications voice usage; do
    shot "$page-1440-$theme" 1440 900 "theme=$theme&page=$page"
    shot "$page-390-$theme" 390 844 "theme=$theme&page=$page&view=phone"
  done
  shot "search-1440-$theme" 1440 900 "theme=$theme&page=general&search=quiet"
  shot "checkins-1440-$theme" 1440 900 "theme=$theme&page=notifications&checkins=on&push=granted"
  shot "playing-1440-$theme" 1440 900 "theme=$theme&page=voice&playing=1"
done
for theme in black warm; do
  shot "general-1440-$theme" 1440 900 "theme=$theme&page=general"
  shot "notifications-1440-$theme" 1440 900 "theme=$theme&page=notifications"
  shot "usage-390-$theme" 390 844 "theme=$theme&page=usage&view=phone"
done
for width in narrow medium wide; do shot "chat-$width-1440-light" 1440 900 "theme=light&screen=chat&width=$width"; done
# break-ui
shot "worst-general-1440-dark" 1440 900 "theme=dark&page=general&data=worst"
shot "worst-notifications-1440-light" 1440 900 "theme=light&page=notifications&data=worst&checkins=on"
shot "worst-notifications-390-dark" 390 844 "theme=dark&page=notifications&data=worst&view=phone&checkins=on"
shot "worst-voice-1440-light" 1440 900 "theme=light&page=voice&data=worst"
shot "worst-voice-390-dark" 390 844 "theme=dark&page=voice&data=worst&view=phone"
shot "worst-usage-1440-dark" 1440 900 "theme=dark&page=usage&data=worst"
shot "denied-1440-light" 1440 900 "theme=light&page=notifications&push=denied"
shot "ios-390-light" 390 844 "theme=light&page=notifications&push=ios&view=phone"
shot "novoices-1440-dark" 1440 900 "theme=dark&page=voice&voices=none"
shot "full-1440-light" 1440 900 "theme=light&page=usage&usage=full"
shot "noplan-1440-dark" 1440 900 "theme=dark&page=usage&usage=none"
shot "quietoff-1440-dark" 1440 900 "theme=dark&page=notifications&quiet=off&push=granted"
shot "noprimary-1440-light" 1440 900 "theme=light&page=notifications&primary=no&push=granted"
shot "nosearch-1440-dark" 1440 900 "theme=dark&page=general&search=lunch%20menu"
