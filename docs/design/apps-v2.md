# Apps v2: Connect apps as OpenBots' own

Status: design. Date: 2026-10-20. Follows `calm-ui.md` §1.7 and `docs/guide/connectors.md`.
**The owner:** "I want OpenBots to feel like an abstraction, a complete product." Executor's "Add an integration" is
the bar. No Executor page, dashboard, name or error shows in any user flow.
**References:** `~/opne-bots-dev/design/grok-ref/`; Executor's UI, `executor/v2/packages/ui/src/implementation/dashboard/*`.
Runtime facts: OAuth is a full-page redirect to a fixed `/api/oauth/callback`; a sign-in lasts 10 minutes; a pasted
URL can only be an MCP server; no device code; a provider can have many accounts. All copy is in Appendix B.

## 0. Rules

1. T3's components (bot-ui copies of Dialog, InputGroup, Badge, ToggleGroup, Command), Grok's amount.
2. One place: the dialog (`/apps` is the same body). Add, sign in, keys and detail are views in it, with a back crumb.
3. The runtime is invisible: its address, version and log move to Settings › Advanced › Diagnostics ("Apps runtime").
   The header "⋯" and both "apps dashboard" buttons go. The license credit stays in About.
4. Every runtime error maps to a plain line (§4). Adding or connecting grants no Bot anything; the trust line stays.

## 1. The dialog · T3 `Dialog` (max-w-3xl, `bottomStickOnMobile`), `DialogPanel` scroll

```
Connect apps                                         [▣▣▣ 3 connected ›]  ✕
[🔍 Search apps, or paste a URL                                         ]
(All) (Email & chat) (Calendar) (Docs & files) (Work) (Code) (More ▾)
Recommended
[▣ Gmail        Read and send email      Connect] [▣ Google Calendar  …   Connect]
[▣ Notion       Pages and databases    Connected] [▣ Airtable  Bases…         Add]
All apps  …                                                  (A–Z, the same cards)
+ Add your own app                         (its tooltip: MCP, OpenAPI or GraphQL)
A Bot gets an app only when you give it one.
```

- **Header:** "N connected" (up to 4 stacked 16px icons, a chevron) opens **Your apps**, Grok's installed view, signed-out
  apps first. Hidden at 0; at 390 only the icons. The setup line ("Setting up apps… 40%") sits under the search while it runs.
- **Search** (InputGroup, rounded-full) filters name, line and category. A pasted `http(s)://` becomes one row that opens §1.2.
- **Chips** (ToggleGroup, single, pill): a fixed set mapped from the catalog's `category`, More a Menu. One row; at 390
  it scrolls sideways (`topbar-scroll-fade`). A chip or a search hides Recommended.
- **Recommended** (≤ 6, not yet connected): OpenBot's first-run apps, templates' suggested apps, the one-tap vendor apps.
- **All apps:** A–Z, 2 columns ≥ 640px, 1 at 390, 40 more per scroll. **The quiet row** (ghost, muted) is last.

### 1.1 The app card · Grok's tile in T3's metrics

40px icon (`rounded-xl`; the catalog's icon for the theme, else bot-ui `AppTile`; `ring-1 ring-border-soft` in dark),
name (`text-sm font-medium`), one line (`text-xs text-muted-foreground`, truncated, full in `title`), one end control.
The card opens the detail (§3); the end control does its own thing. No "⋯" on cards.

| State | End control | Line |
| --- | --- | --- |
| In the catalog, needs a sign-in | Connect (secondary pill): adds it, then signs in | its one line |
| In the catalog, no sign-in | Add (secondary pill) | its one line |
| Added, no account yet | Connect | Not signed in |
| Connected | Connected (T3 outline Badge) | the account; "+1" for two |
| Signed out (expired, revoked) | Sign in again | Signed out |
| Signing in | Spinner, Connecting…, Cancel | Finish in the window that opened |
| Its server is down | none | Not answering right now |

The "Connected" moment stays as built (`fresh-highlight`, the check's pop), once, when you're back.

### 1.2 Add from a URL · a dialog view; T3 `Field`, `Input`, `ToggleGroup`

Address (the pasted URL), Name (from the server's own name), and MCP · OpenAPI · GraphQL picked by what the address
answers. Add app checks the server. No sign-in: added, back to the grid, the card highlighted. Browser sign-in: on to
§2.1. Needs a key, or OpenAPI and GraphQL: one honest line each (the runtime imports only MCP that signs in with a
browser; building the others is a separate decision). `http://` only for this computer.

## 2. Connecting an account, inside OpenBots

### 2.1 Browser sign-in (OAuth) · a popup and our own callback page

1. Connect opens a 520×680 popup during the click (`window.open`, then `opener = null`), showing "Opening Google…".
2. The launcher starts the sign-in with **OpenBots' origin** as the return address, so the provider comes back to
   `http://127.0.0.1:<OpenBots port>/api/oauth/callback` (the runtime's fixed path, on our origin). bot-web serves it.
3. **The callback page** (a bot-web route, no shell): the wordmark, the app's icon, one line. It posts the callback URL
   to the launcher (`completeOAuth`), shows the account, tells the dialog over `BroadcastChannel("openbots:apps")` and
   closes itself after 1.5 s. On failure: the §4 line and Back to OpenBots.
4. **While waiting** the card shows a spinner, its line, Show window (focuses the popup) and Cancel. The dialog stays
   usable; polling stays as the fallback; after 10 minutes the sign-in times out.
   **Cancel is final.** Allow in a window left open afterwards connects nothing, and that window says the sign-in was
   cancelled. A sign-in that finished just before the Cancel is undone: its account is unlinked and removed. Only an
   account that sign-in made is ever removed, and only when no other account signs in at the same service: removing one
   asks the service to revoke it, which can sign the same person's other account out. Otherwise, or when the runtime
   refused, the card says Connected with the account. A Cancel nobody heard says "Couldn't cancel. Try again."
5. **Popup blocked:** the tab itself goes; `sessionStorage` `openbots.apps.return` brings it back to `/apps?app=<id>`.
   **Phone:** the return address is the computer's, so the card asks you to sign in there. A new account is named
   by its email (else "Account 2"), never asked.

**Device code** is reserved (the runtime has none): the code in `text-2xl font-mono`, Copy, the vendor's link, the wait.
**A key or credentials** is a dialog view: one Field per field in the method (secrets as password inputs), where to find
it, that it stays on this computer. Connect checks the key when the app can. Two methods: a ToggleGroup, sign-in first.

### 2.2 Google: the one-time sign-in key · a guided card, never an error

When Google's sign-in needs our own client (`mode: client-required`, or the setup fails with a client reason), Connect
opens this view instead of the popup: one card, three numbered rows (T3 `SettingsGroup`).

1. **Make a sign-in key in Google Cloud.** Open Google Cloud ↗ (console.cloud.google.com/apis/credentials). A "Show me
   how" fold: a project; Create credentials › OAuth client ID › Web application; yourself as a test user on the
   consent screen; turn on the APIs you'll use (Gmail, Calendar, Drive).
2. **Add this redirect address.** A read-only mono input with Copy (T3's `anchoredCopyToast`).
3. **Paste the Client ID and Client secret.** Save and sign in goes on to §2.1.

Under it, one line: once per computer, for every Google app. Settings › Apps › Google sign-in key keeps it (Replace,
Remove). Google's `redirect_uri_mismatch` reopens this view at step 2 with its line. The address must never change,
so it uses the launcher's fixed loopback port, never a phone's or tunnel's origin.

### 2.3 More accounts, signing in again, disconnecting

- **Another account:** the detail's Add another account runs §2.1–2.2 again. Grants name the account
  (`slug@account`); with two or more, a Bot's Apps row has a Select of accounts.
- **Signed out:** Sign in again on the card and the account's row; an amber dot on the sidebar pill. It reconnects the
  same account (`account: <id>`), so grants keep working. A chat call that failed keeps its card.
- **Disconnect** (the account's "⋯"): a confirm dialog; it revokes at the provider when it can, else says to.

## 3. An app's detail · a dialog view (T3 `settingsLayout` rows); at 390 the sheet's next page

The crumb; 48px icon, name, one line; Connect or the Connected badge. Then:
- **What it can do:** up to four rows in plain words with a count (Reads; Changes, Sends and Deletes each "asks
  first"). "See all N actions" folds the tools' titles in sentence case, grouped the same. Move money is off.
- **Bots with access:** faces and names, each a link to that Bot's Apps. Give to a Bot (a Menu of Claude Bots) opens
  its grant editor for this app, read only to start.
- **Accounts:** a row each (email, health, "⋯": Sign in again, Rename, Disconnect), then Add another account.
- **Remove** (ghost destructive, last): the existing dialog, naming the Bots that lose it.

## 4. Errors in plain words (runtime tags mapped; raw text only in Diagnostics)

| When | Where | Action |
| --- | --- | --- |
| Apps runtime not running (after one quiet restart) | the line under the search | Start apps |
| Setup download failed, or didn't match its pin | the same line | Try again |
| This computer can't run apps | the same line | Use another computer |
| Sign-in cancelled or access not allowed | the card, quiet (not red) | — |
| Sign-in timed out (10 minutes) | the card | Try again |
| Missing permission | the card, the account row | Sign in again |
| Key refused / couldn't check it | the key form | — / Connect anyway |
| The app's server is down | the card, the detail | Try again |
| URL unreachable, not an app, too slow, name taken | the URL form, under its field | — |
| Return address refused | Google: §2.2 at step 2; others: the card | Try again |
| Anything else | where it happened | Try again, Copy details |

## 5. Apps elsewhere

- **OpenBot's first-run cards** (`FirstRun.tsx`): Connect opens the dialog at that app and starts it; then Connected.
- **A Bot's Apps:** a row per granted app (icon, name, account, classes); Sign in again when signed out; Add an app.
- **Approval card:** the header's `AppChip`; with two accounts the target row names the account.
- **Sidebar pill:** up to 3 connected icons and the amber dot; its accessible name says both.
- **Command palette** (T3 `command.tsx`): Connect apps, and Connect <app> per catalog app.

## 6. Element counts (calm-ui's counter; targets until `calm-shots.ts` measures the build)

| Screen | 1440 | 390 | Before (1440 / 390) |
| --- | ---: | ---: | --- |
| Dialog at rest (3 connected) | 26 | 15 | 49 / 40 |
| Your apps (3 connected) | 8 | 8 | — |
| Signing in (one card waiting) | 28 | 17 | — |
| Callback page | 4 | 4 | Executor's page |
| Key form | 9 | 9 | — |
| Google sign-in key | 12 | 12 | a raw error |
| Add from a URL | 8 | 8 | 9 (custom app dialog) |
| App detail (Gmail, 1 account, 2 Bots) | 15 | 13 | — |

Light and dark count the same; in dark, icons keep their tile and ring, and the only colour is the amber dot.

## Appendix A. Data each screen needs (from the runtime, through the launcher)

| Screen | Needs | Today |
| --- | --- | --- |
| Grid, Your apps | catalog: id, name, description, category, icons (light/dark, bytes served by the launcher), auth methods, added; apps: id, slug, name, state, accounts (id, label, health), requirement (provider, scope, cardinality) | `/v1/executor/available`, `/catalog` (no icons, health or cardinality) |
| Add from a URL | a probe without adding: kind, server name, needs sign-in, reason | `/apps/custom` adds; no probe |
| OAuth | client options (mode, stored clients); start with our return origin → authorizationUrl, connection, expiresAt, redirectUri; complete(callbackUrl) → account | a connect link to the runtime's page |
| Key form | the method's fields (label, secret, hint), a docs link, the check's result | new |
| Google key | the exact redirect address; save a client (id, secret) for provider `google` | new |
| Accounts | add, rename, reconnect (`account`), disconnect → revoked or not | disconnect only |
| Detail | tools (title, class); the Bots granted (overview) | catalog, overview |
| Errors | each failure as a tag (§4), plus its raw text for Diagnostics | partly |
| Live | a change feed (the runtime's SSE overview), so Connected lands without polling | polling |

Open for the API researcher: does the runtime honour our origin for the return address, and is a stored client shared
by every app of one provider?

## Appendix B. Copy (all of it)

- **Dialog:** Connect apps · N connected · Search apps, or paste a URL · All · Email & chat · Calendar · Docs & files
  · Work · Code · More · Recommended · All apps · Add your own app (tooltip: MCP, OpenAPI or GraphQL) · No app called "x". Add it
  from its URL. · Setting up apps… N% · A Bot gets an app only when you give it one. · Apps work with Claude Bots. Codex Bots can't use apps yet. · Your apps
- **Card:** Connect · Add · Connected · Sign in again · Connecting… · Cancel · Not signed in · Signed out · +1 · Finish
  in the window that opened · Show window · Not answering right now · Sign in from your computer.
- **Add your own app:** Address · Name · MCP · OpenAPI · GraphQL · Add app · Checking the server… · Added Linear. It
  needs no sign-in. · This server needs a key. OpenBots can add it once it signs in with a browser. · OpenBots can't
  add OpenAPI or GraphQL apps yet. · Use https://, or http:// for an app on this computer.
- **Sign-in:** Opening Google… · Connecting Gmail… · Gmail is connected · as you@gmail.com · You can close this window.
  · Gmail didn't connect · Back to OpenBots · Account 2
- **Key form:** Connect Resend · Get this from your Resend account settings. · It stays on this computer. Bots never
  see it. · Checking… · Sign in · Use a key
- **Google key:** One-time setup: a Google sign-in key · Make a sign-in key in Google Cloud · Open Google Cloud · Show
  me how · Add this redirect address · Copy · Copied · Paste the Client ID and Client secret · Client ID · Client
  secret · Save and sign in · Once per computer. Gmail, Calendar, Drive, Docs and Sheets all use it. · Google says this
  address isn't on your sign-in key. Add it in step 2. · Google sign-in key · Replace · Remove
- **Detail:** What it can do · Reads: search and read your email (12) · Changes: labels and drafts (5) · Sends: send
  email (2) · Deletes (1) · asks first · See all N actions · Move money: off in OpenBots · Bots with access · No Bot
  has it yet. · Give to a Bot · Accounts · Working · Add another account · No sign-in needed. · Rename · Disconnect ·
  Remove Gmail
- **Disconnect:** Disconnect you@gmail.com? · Chief of Staff loses Gmail until you sign in again; its access stays set.
  · Google's access is revoked too. / Also remove OpenBots' access in your Google account settings.
- **Errors (§4, in order):** Apps aren't running. · Start apps · Couldn't download apps. Check your connection. · The
  apps download didn't check out, so nothing was installed. · Try again · Apps need a newer computer. · Use another
  computer · Sign-in cancelled. Nothing was saved. · Sign-in timed out. · Connected, but Google didn't allow everything
  Gmail needs. · Resend didn't accept this key. · Couldn't check it with Resend right now. · Connect anyway · Linear
  isn't answering right now. Bots can't use it until it's back. · Couldn't reach that address. · That address isn't an
  app OpenBots can add. · The server took too long. · You already have an app called Linear. · Linear didn't accept
  OpenBots' sign-in address. · Something went wrong. · Copy details
- **Elsewhere:** Connect apps, 3 connected, Gmail is signed out · Add an app · Connect <app>
