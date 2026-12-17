# FAQ

**Does this use my Claude subscription? Is that allowed?**
Bots run the unmodified `claude` binary on your own Claude Code sign-in, on your own machine.
Anthropic's [legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance) says
its policy does not "prevent an end user from signing in to the unmodified Claude Code binary with
their own Claude subscription". It also says Pro and Max limits "assume ordinary, individual
usage", and these rules have changed several times in 2026. We read them as allowing one person to
run OpenBots on their own sign-in. This is not legal advice: read the
[compliance contract](../launch/compliance-contract.md) and the current pages.

**What does it cost?**
OpenBots is free. Bots spend your plan's limits (or your API or Bedrock bill), and routines add up.
**Settings › Models and usage** shows your plan's usage, a ring per limit, and one sentence on whether
the routines due before your weekly limit resets should fit in what is left: an estimate from their
recent runs, never a promise, and it says so when there isn't enough to tell. Each Bot's panel (**Advanced › Notifications**) shows its real token counts and
an estimated share of your plan window (an estimate, not a bill).

**Which model do my Bots use?**
A new Bot starts on Claude Sonnet 5.5 at Medium effort: balanced for a teammate that runs routines
all day. Change it for new Bots in **Settings › General › Starting model**, or for one Bot in its
panel (**Details › Model**). A Bot keeps its own model until you change it; when some Bots run on
another model, the Starting model row says how many and moves them on a tap. If your Claude
setup doesn't offer Sonnet 5.5, new Bots start on its own default and the row says so. Codex Bots
run on Codex's models, also at Medium.

**What happens when my Bot's model can't answer?**
Nothing changes unless you pick a fallback: the reply shows what went wrong and what to do. In a Bot's
panel, **Details › Fallback** picks one other model. Then, when the Bot's model can't answer a message
you sent because of a usage limit, a sign-out, an overload or a dropped connection, and before it did
anything, the fallback answers that one message and the chat says so in one line ("Claude Sonnet 5.5
could not answer (usage limit). GPT-5.5 answered this one."). Your next message goes to the Bot's own
model again. It never uses a model you didn't pick or a provider that isn't signed in, never repeats
work that already started, and switches at most three times an hour in one chat. It covers the
messages you type in the app; routines, Slack and Telegram chats, handoffs and group chats keep
today's failure card. Each switch is recorded on the computer in `control/limits/fallback.json` in
the OpenBots state folder.

**Does it work when my computer is off or asleep?**
No. Bots and routines run while your computer and OpenBots run. Setup installs a small user service
so OpenBots keeps running when you log out and comes back after a restart (Settings › Computer ›
**Keeps running after a restart** turns it off; [Always on](install.md#always-on)), so an always-on machine
(a home server, a cloud desktop) keeps your Bots available. A daily routine due while the computer was
off is skipped, unless you turn on **Catch up on start** for it (off by default). Then it runs once
when OpenBots starts. See [Routines](routines.md#catch-up-on-start).

**Does it run on a Mac or Windows?**
On a Mac with Apple silicon, yes ([On a Mac](install.md#on-a-mac)); the Bots' own browser is Linux
only, and a Bot's `git` needs Apple's command line tools (`xcode-select --install`). On Windows it runs inside WSL 2 and opens in your Windows browser ([On Windows](windows.md));
there's no Windows app. From any laptop you can also run OpenBots on another computer and
[connect](install.md#from-your-laptop) to it over SSH.

**Can my team share one install?**
No. One owner per install. To share a Bot, export it as an `.openbots.json` file (no memory, no
secrets). Importing one shows a preview first, and it arrives with routines paused and no apps.

**Can Bots talk to each other?**
Yes. Through [handoffs](handoffs.md), one step at a time, with your OK. Or put 2 to 6 of them in a
[group chat](rooms.md): one conversation where each answers in turn.

**Can I change how it looks?**
Settings › General › Appearance: five themes (Light, Warm, System, Dark and a true Black for
OLED screens), how wide the chat gets on a computer (Narrow, Medium, Wide), and Motion: as your
computer is set, or Reduced, where things fade but never slide, grow or bounce: the sidebar's Bots
and the Tasks rows take their new places at once, and a jump to a quoted message, a card or a
setting goes straight there (as it does after a key press with either setting). ⌘⇧L (Ctrl+Shift+L)
swaps light and dark: Light with Dark, Warm with Black. Each is kept on this browser.
Words follow your browser's text size: raise it in the browser's settings and the app grows with
it. On a touch screen (a phone, one held sideways, a touch tablet) what you tap is at least 44 px
across, for a finger.

**Is there a native phone app, a voice mode, or Slack and Telegram bridges?**
No native app: the web app installs on your phone, and pushes come by Web Push or ntfy. Voice is
dictation and read-aloud in the chat; Settings › Voice picks this browser's reading voice and
speed, the language you dictate in, the microphone, and whether letting go of a held ⌘D sends.
A voice marked Online sends the text it reads to its maker. A Bot can answer in a Slack DM or a Telegram chat
([Channels](channels.md)); approvals still happen in the app.

**Can a Bot schedule its own work?**
A Claude Bot can. Ask for a routine in its chat and it saves it itself. It can also start helpers
that work on part of a task in its folder, and show a Page in its chat. Its permission level
decides whether each of these needs your tap ([Routines](routines.md#the-cap-on-automatic-work)).
Codex Bots propose a routine card for you to create instead.

**Can a Bot use git?**
Yes, but not in its own folder itself: there it fails on purpose. On Linux a Bot keeps a
repository in a subfolder of its folder; on a Mac, in its temp folder. See
[A Bot and git](safety.md#a-bot-and-git).

**Can I use the chat server's own web page?**
It isn't part of OpenBots, and answering a Bot's approvals there skips OpenBots' checks. See
[Safety](safety.md#the-servers-own-web-ui).
