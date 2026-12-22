# Your phone: the app, push and remote access

OpenBots listens only on 127.0.0.1, so out of the box you use it from a browser on the same
computer. To use it from your phone you need three things, each covered below:

1. [Remote access](#remote-access-over-tailscale), so the phone can reach this computer. It runs
   over Tailscale, on your own tailnet only.
2. [The installable app](#the-installable-app), so OpenBots opens like an app.
3. [Push](#push), so the phone hears when a Bot needs you.

There is no phone app to download yet: the web app installs on your phone instead.

<p>
  <img src="../showcase/phone-home-390-dark.png" width="260" alt="OpenBots on a phone: your initials, Search and + along the top, Tasks with 3 waiting, three pinned Bots as large faces with a dot that needs you, then Expense Manager working, Travel Planner and Project Tracker with their last messages">
  <img src="../showcase/offline-390-dark.png" width="260" alt="The installed app on a phone while OpenBots is stopped: OpenBots isn't running on this computer; start it with openbots start; this is the copy of the app saved here">
</p>

## Remote access over Tailscale

[Tailscale](https://tailscale.com/) Serve gives you HTTPS on your own tailnet only, with a real
certificate, no open port, no router change, and no company in between that can read your chats.
Your phone gets one address, `https://<computer>.<tailnet>.ts.net`. Funnel (Tailscale's public
sharing) is refused, and turns remote access off if it's ever switched on for its port.

### Turn it on

1. Install Tailscale on this computer and on your phone, and log in to both as you.
2. In OpenBots on this computer, open **Settings › Computer**. **Remote access** says what
   Tailscale still needs, one thing at a time, with a link to fix it: install it, open it and sign
   in, turn on MagicDNS and HTTPS certificates in the
   [admin console](https://login.tailscale.com/admin/dns) (once per tailnet), and on Linux, once,
   `sudo tailscale set --operator=$USER`. It checks again by itself, or tap **Check again**.
3. Turn the switch on. OpenBots sets up Tailscale Serve for you and checks the address through
   your tailnet name (the first time can take a minute). The switch turns on only once that check
   passes. `openbots url` on this computer does the same and prints the address.
4. Tap **Add a phone** and scan the QR code with your phone's camera. On an iPhone, add OpenBots to
   the Home Screen first, open it from there, and enter the code.
5. Turn pushes on when it asks.

Only this computer can turn remote access on: a phone's sign-in can't, and neither can a request
that comes through remote access itself.

Port 443 is the default. If another app on this computer already uses 443 for its own Tailscale
HTTPS, `openbots url` uses 8443 (else 10443) and says so: it never changes a mapping it didn't make.
`--https-port N` picks a port. `openbots url` again later prints a fresh pairing code for another
phone (so does **Settings › Computer › Add a phone**, or `openbots pair --phone`). If `tailscale`
isn't on your `PATH`, set `OPEN_BOTS_TAILSCALE` to its path.

### What a phone can and can't do

<img src="../showcase/phone-chat-approval-390-dark.png" width="260" alt="Chief of Staff's chat on a phone with a card asking to change notes/today.md, large Allow once and Deny buttons, and a ⋯ for the rest">

A phone can:

- chat with your Bots and answer their cards;
- send them files and open the files they make;
- read and edit their memory;
- pin, hide or tag them;
- keep paused Bots paused or resume them;
- make pushes quieter.

These stay on the computer (the phone says "Change this on your computer."):

- making, importing, editing or deleting a Bot;
- Connect apps and a Bot's apps;
- Set up and the Bots runtime;
- adding routines;
- the files you sent;
- the push server;
- Devices;
- answering handoffs between Bots.

On a Mac, a phone can open a Bot's files and read all of its memory, but it can't send files, and
it edits only `MEMORY.md` and `USER.md`: macOS gives OpenBots no safe way to write inside a folder a
Bot could be changing at the same moment. On Linux a phone has all of it.

### Keeping it safe

- **A lost phone:** **Settings › Computer › Manage devices**, tap its row, then **Sign out** (**Sign
  out others** signs out every other phone and browser), or `openbots devices --revoke <id>`
  (`--revoke-all` for every phone; both ask the server again, and exit 1 when it still has a sign-in
  of that phone). It's signed out of OpenBots and its server at once, and gets no
  more pushes; if the page says it may still be signed in, press it again. A phone holds its own credential, never this computer's. It can't change what a Bot
  may do, but it can chat and answer cards until you revoke it, so revoke it.
- **Signing out on the phone itself** (**Settings › Computer › Sign out this phone**, or **Forget** in
  the phone app) needs the computer to answer. When it doesn't, the phone says it may still be signed
  in there and keeps its key, so you can try again; or sign it out on the computer. The phone app can
  also forget the computer anyway: then only the computer can end that sign-in.
- **Someone else on your tailnet:** every request must come from a device logged in as you (the
  owner check), and when other people's devices are on your tailnet, `openbots url` prints an
  access rule that keeps them off the port.
- **Watched:** every 10 minutes the launcher reads `tailscale serve status`. Funnel, a changed
  mapping or another login turns remote access off, with a push that says so. Tailscale logged
  out or stopped for 25 minutes reads as off until it's back. Another app's Tailscale HTTPS on a
  port OpenBots doesn't use changes nothing.

### Check it, or turn it off

- `openbots url status` and `openbots url check` show and re-test it; `openbots url --plain`
  prints just the address, for scripts.
- `openbots url off` turns it off and removes the Tailscale Serve mapping it made (the switch under
  **Settings › Computer › Remote access** turns it off too; the mapping then goes at the next `openbots stop`). Phones
  stay paired for when you turn it on again. The switch in Settings brings it back at the same address when its port is still free; `openbots url` picks its port afresh.
- `openbots stop` removes that mapping too, so nothing answers your phone's address while OpenBots
  is stopped, and the next `openbots start` brings it back.
- `openbots devices` lists the paired phones.
- Set up before v0.4, with three ports (443, 8443, 9443)? It keeps working. `openbots remote enable`
  moves it to the one address and removes the old mappings; phones then pair again.

### Not Tailscale?

Cloudflare Tunnel or a public reverse proxy aren't supported: they end TLS outside your machines.
On a work laptop where Tailscale isn't allowed, use an SSH tunnel to `127.0.0.1` instead:
`node openbots-connect.mjs you@your-server` (one file, inside the release's package) sets it up and pairs your laptop's browser
([From your laptop](install.md#from-your-laptop)). A phone has no such path yet: its SSH app drops
the tunnel whenever it sleeps.

## The installable app

The web app installs like an app (Chrome or Edge: **Install app**; Android: **Add to Home
screen**; iPhone and iPad: Safari's **Add to Home Screen**).

It keeps a copy of itself on the device, so it opens even when your computer doesn't answer. Then
it says which part failed: this device is offline, the computer doesn't answer, or OpenBots' server
on it isn't running. Nothing can be answered from that copy, and nothing is queued: an approval
sent late could approve something you no longer mean. A new version shows **Update ready ·
Reload**.

- On this computer the app is at `127.0.0.1`. Remote access uses a new address, so a phone set up
  before pairs and turns pushes on once more there.
- `openbots start --no-service-worker` (or `OPEN_BOTS_SERVICE_WORKER=0`) serves the app without its
  offline copy and removes one a browser already installed: the way out if it ever misbehaves.

## Push

The launcher sends pushes, not the Bot. You get one when:

- a Bot needs you (a card waits, including a handoff or its answer);
- a routine finished, or a rule you saved let it send or fetch something;
- a Bot ran into an error;
- a Bot hit a plan limit or was paused (a routine pauses too when its model isn't available here);
- and, if you turn it on, a Bot replied to something you started and haven't seen.

A push carries a summary or only a title: never message text, email contents, tool arguments, file
names or secrets. Quiet hours, a per-hour limit and per-Bot mute are in **Settings ›
Notifications**. Nothing is pushed about a Bot while you're using its chat.

Quiet hours are drawn as a line of your day: drag either end of the dark band, or the band itself,
in steps of 15 minutes (at least 30 minutes long), or type the two times under it. With a handle
focused, the arrow keys move it 15 minutes and Page Up and Page Down an hour. A paired phone can
turn quiet hours on; moving them or turning them off is done on your computer.

If this browser hasn't been allowed to show notifications, the page says so first, with **Allow**.
If the browser blocks them, it says where to allow them in the browser's settings, and the note goes
away by itself once you do.

A card that still waits, and that you haven't worked with (no key or tap on its chat since it
arrived), gets a reminder 15 minutes after it arrived and another after 2 hours, then no more
(**Settings › Notifications**, "Remind me when a card still waits"). The card itself says "Waiting
since 9:14 AM".

There are two ways to receive pushes. Both are off until you turn them on.

<img src="../showcase/this-device-390-dark.png" width="260" alt="Settings, Notifications on a phone: Push to this device on, an offer to also push when a Bot replies, Send a test, and the list of devices that get pushes">

- **This device** (**Settings › Notifications › This device**): Web Push to the browser you're in, encrypted for
  that browser, so the push service (Google's, Apple's, Mozilla's or Microsoft's) can't read it. It
  arrives while OpenBots is closed, and tapping it opens the Bot's chat at the card. Settings lists
  every device that gets pushes, and Remove stops one at once.
- **[ntfy](https://ntfy.sh/)** (ntfy.sh or your own server), once you set a topic in **Settings ›
  Notifications**. On ntfy.sh, anyone who knows the topic name can read its pushes: use a generated
  topic, an access token or your own server.

On iPhone and iPad, Safari delivers Web Push only to an app added to the Home Screen. Install it
there first, or use ntfy.
