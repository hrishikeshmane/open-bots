# Third-party notices

OpenBots is MIT licensed (see [LICENSE](LICENSE)). It includes the third-party code and assets below,
each under its own licence. Packages installed from npm carry their own licence files.

## T3 Code

The UI files copied into `packages/bot-ui` (each starts with a "Copied from T3 Code" or "Adapted
from T3 Code" line; the list is `packages/bot-ui/SYNC.md`), and the desktop shell pieces copied or
adapted into `apps/desktop` (the list is `apps/desktop/SYNC.md`), from
https://github.com/pingdotgg/t3code.

MIT License. Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Ionic keyboard assist

The on-screen keyboard detection in `packages/bot-ui/src/lib/softwareKeyboard.ts` (copied from T3
Code) is adapted from Ionic's keyboard assist,
https://github.com/ionic-team/ionic-framework/blob/main/core/src/utils/keyboard/keyboard.ts.

MIT License. Copyright (c) 2015-present Drifty Co. The MIT permission notice above applies.

## Inter

The font `packages/bot-ui/src/fonts/InterVariable.woff2`, https://github.com/rsms/inter.

SIL Open Font License, Version 1.1. Copyright (c) 2016 The Inter Project Authors. The full licence
is `packages/bot-ui/src/fonts/Inter-LICENSE.txt`.

## lottie-web

The animation player `packages/bot-ui/src/vendor/lottie-light.js` is the light SVG build of
lottie-web 5.13.0 (`build/player/esm/lottie_light.min.js` of the npm package, unmodified),
https://github.com/airbnb/lottie-web. It plays the Bot avatars.

MIT License. Copyright (c) 2015 Bodymovin. The MIT permission notice above applies.

## ws

The WebSocket client in the launcher's bundled server client (`dist/kit/t3-adapter/script.mjs` of the
release package) is ws 8.22.0, unmodified, https://github.com/websockets/ws.

MIT License. Copyright (c) 2011 Einar Otto Stangvik, (c) 2013 Arnout Kazemier and contributors,
(c) 2016 Luigi Pinca and contributors. The MIT permission notice above applies.
