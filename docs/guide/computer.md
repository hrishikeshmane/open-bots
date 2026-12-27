# A Bot's own browser

A Bot can have its own web browser, where it opens pages, reads them, clicks and types.
It's off until you turn it on: open the Bot's panel (the button at the top right of its chat), go to its **Computer** tab and press **Turn on** (or **Advanced › Computer**). It works on Linux only: the browser runs inside a Linux sandbox (bubblewrap) that walls it off from your files and your network, and a Mac has no such box for it yet. It doesn't start on Ubuntu 23.10 and later with Ubuntu's own settings, whose AppArmor blocks that sandbox ([why](troubleshooting.md#every-command-a-bot-runs-fails)). On Linux arm64, OpenBots has no sandbox tools of its own yet, so [build them once](sandbox-without-root.md#2-or-build-them-by-hand) first.

The Computer tab shows the browser live. **Open a browser** starts it and hands it to you, so you can type an address or sign in first. The panel shows who is using it, with **Take over** and **Give back**. Full screen opens the larger Computer page, and the × closes the browser; the Bot opens it again the next time it needs it. When a Bot can't have a browser here, the panel says why and what to do.

The first time, the browser itself needs installing on this computer: press **Install the browser** in the panel's Computer tab (a one-time download of about 132 MB, with its progress), or run `openbots tools install`. OpenBots checks the download's size and SHA-256 against the ones written into it before it unpacks anything, and keeps the browser in its own folder. A phone can watch but not install it: install it from the computer.

- The first time a Bot opens a new site, sends a form or posts something, it asks you. **Allow for this site** lets it open that site from then on without asking. The Computer page lists those sites, each with **Remove**.
- For sign-ins, codes and payments, press **Take over**, do it yourself, then **Give back**. The Bot waits and sees nothing while you have it. You can also take over before the Bot opens anything, to type an address and sign in first.
- Files a site downloads wait on the Computer page. The Bot can't open them until you press **Save to the Bot's folder**.
- A link that opens a new tab shows up as a second tab you can look at. The Bot keeps its own tab.
- Each Bot's browser is separate from your own browser and from your other Bots, and it can't reach your computer or your network.
- **Sign out of every site** forgets everything the Bot was signed in to, and can forget its allowed sites too.
