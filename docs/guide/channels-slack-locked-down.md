# Slack in a locked-down workspace (DM only)

Talk to one of your Bots in a Slack direct message, in a workspace where admins approve every
app. This profile asks for as little as possible: it works over an outbound connection (no
public URL), uses only scopes that admin-gated workspaces usually approve on their self-service
path, and the Bot only ever talks to you, in your DM. Design: [docs/hld/channels.md](../hld/channels.md).

**Before you start.** Messages you send and the Bot's replies pass through Slack's servers. Your
Bot's model calls still go wherever your OpenBots provider sends them; if your organisation
requires an approved model backend, check that first. If your workspace offers a sandbox or
test workspace, try the app there before asking for the real install.

## 1. Create the app from the manifest

In OpenBots: **Settings › Notifications › Channels › Slack › Connect**, choose **Workspace-approved, DM only**,
and copy the manifest (or use the one-click link next to it). On api.slack.com/apps:
**Create New App › From a manifest**, pick your workspace, paste it.

```json
{
  "display_information": { "name": "My Bot", "description": "My OpenBots assistant (DM only)" },
  "features": {
    "app_home": { "home_tab_enabled": false, "messages_tab_enabled": true, "messages_tab_read_only_enabled": false },
    "bot_user": { "display_name": "My Bot", "always_online": true }
  },
  "oauth_config": {
    "scopes": {
      "bot": ["chat:write", "im:history", "im:read", "im:write", "reactions:write", "files:read", "files:write"]
    }
  },
  "settings": {
    "event_subscriptions": { "bot_events": ["message.im"] },
    "interactivity": { "is_enabled": false },
    "org_deploy_enabled": false,
    "socket_mode_enabled": true,
    "token_rotation_enabled": false
  }
}
```

Rename `My Bot` if you like. Change nothing else: in an approval-gated workspace, adding a
scope later means asking for approval again.

### Why each scope

| Scope | Why OpenBots needs it |
|---|---|
| `chat:write` | post the Bot's replies in your DM |
| `im:history` | read the messages you send the Bot, and catch up on ones sent while your computer was asleep |
| `im:read` | find the DM between you and the app |
| `im:write` | open that DM to send a notification before you've written first |
| `reactions:write` | the ⏳ reaction that says "working on it" |
| `files:read` | receive files you attach (saved to the Bot's `inbox/`) |
| `files:write` | asked for now so a later version can send files back without a new approval; OpenBots doesn't send files yet |

What it deliberately leaves out: `users:read` (OpenBots never looks up names; you are the only
person it answers), `assistant:write` (Slack's AI-assistant pane), any channel, group, search
or admin scope, and slash commands. These are the ones that usually trigger a full security
review. Socket Mode means Slack never needs to reach your computer.

## 2. Make the two tokens

1. **App-level token** (starts `xapp-`): **Basic Information › App-Level Tokens › Generate**,
   scope `connections:write`. This opens the outbound connection.
2. **Ask for the install.** In a gated workspace this is **Request to Install** (or your
   workspace's equivalent). Typical questions and honest answers for this profile: it uses
   Socket Mode, so there is no request URL; it is DM-only between the app and you, so it reads
   no conversations between people; it never joins channels; replies are AI-generated (OpenBots
   adds a one-line "AI-generated" note to each reply in this profile). Some workspaces also ask
   you to add a review account as an app collaborator or to name an owning team: do that
   before submitting, or the request may be cancelled.
3. **Bot token** (starts `xoxb-`): once approved, **OAuth & Permissions › Install to
   Workspace**, then copy the Bot User OAuth Token.

## 3. Paste, pair, talk

1. Back in OpenBots, paste both tokens. OpenBots checks them with Slack before saving and
   keeps them only on this computer (in its own state folder, readable by you alone; never in
   a Bot's folder).
2. Tick the box that says messages pass through Slack, and pick the Bot this DM talks to.
3. **Pair.** OpenBots shows a 6-digit code. In Slack, open the app's DM (search its name under
   Apps) and send the code. OpenBots then asks "Pair with U04ABCDK2 in <workspace>?" (your full Slack member id): confirm.
   From now on the app answers only you. Anyone else who messages it gets no reply at all.
4. Send your Bot a message. It reacts with ⏳ while it works, then replies.

## 4. The session: "Tap to continue"

A Slack account is not a device you've checked, so this profile keeps the conversation on a
short leash. After **15 minutes idle** (or **2 hours** in total) the Bot stops acting on Slack
messages and replies once with **Tap to continue**. Open that link on a phone or computer
that's already paired with OpenBots. Messages you sent in the meantime haven't run: the page
lists them with their times and asks **Send them** or **Discard** (with none waiting it's one
**Continue**). If you continue without choosing, this profile discards them, so a message sent
from a lost phone never runs unseen. The link alone does nothing: it only works inside an
OpenBots you're already signed in to. No remote access? Press **Continue** in Settings ›
Channels on your computer; it shows the same list. You can change both limits in Settings; the
full Slack profile defaults to longer ones.

## 5. What it can and can't do

- It answers in your DM. Messages from Slack count against the Bot's daily limit on automatic
  work (48 a day unless you changed it).
- It **never approves anything from Slack.** When a Bot needs you (a command, a send, a file
  change), Slack gets a short note and you answer in the OpenBots app.
- Messages older than 30 minutes (say, from while your computer slept) wait: the Bot tells you
  how many it missed and acts on them only if you reply **go**.
- Replies longer than about 3,500 characters end with "Read the rest in the app".
- The conversation is an ordinary chat named "Slack" in that Bot's chats in the app.

## 6. Turning it off

- **Pause** (the switch in Settings › Notifications › Channels) closes the connection and keeps the tokens.
- **Disconnect** deletes the tokens, the pairing and the queue on this computer and revokes the
  bot token with Slack. To finish at Slack: **App-Level Tokens › Revoke**, then **OAuth &
  Permissions › Revoke tokens**, or remove the app from the workspace.
- Run the app from one computer only. If a second OpenBots connects with the same tokens, the
  newer one steps aside and Settings says where it's connected; **Use this computer** moves it.
