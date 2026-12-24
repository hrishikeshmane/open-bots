# bot-web features

How a bot-web feature plugs into the shell, and what each existing feature owns.

Each feature owns `apps/bot-web/src/features/<id>/` and default-exports its definition from
`register.ts`. `src/features/index.ts` collects every `*/register.ts` with `import.meta.glob`,
so **adding a feature never edits a shared file**. Ids must be unique (checked at startup) and
the feature id must equal the folder name.

```ts
// apps/bot-web/src/features/<id>/register.tsx (register.ts or .tsx): the shape, not a real feature
import { createRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { defineFeature } from "../../app/registry/types";
import { ToolbarButton } from "../../app/shell/Toolbar";
import { BotProfile } from "./BotProfile";
import { NewBotPage } from "./NewBotPage";
import { RosterSection } from "./RosterSection";
import { useBotJumpCommands } from "./useBotJumpCommands";

export default defineFeature({
  id: "roster",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/bots/new", component: NewBotPage })],
  sidebar: [{ id: "roster.bots", order: 100, slot: "main", component: RosterSection }],
  toolbar: [
    {
      id: "roster.new-bot",
      order: 100,
      area: "end",
      component: ({ mode }) => (
        <ToolbarButton label="New Bot" mode={mode} render={<Link to="/bots/new" />}><PlusIcon /></ToolbarButton>
      ),
    },
  ],
  details: [
    { id: "roster.profile", order: 10, title: "Profile", when: (s) => s.kind === "bot", component: BotProfile },
  ],
  commands: [
    { id: "roster.new-bot", title: "New Bot…", group: "Bots", shortcut: "mod+shift+n", run: ({ navigate }) => navigate("/bots/new") },
  ],
  paletteSources: [{ id: "roster.jump", group: "Bots", useCommands: useBotJumpCommands }],
});
```

**What a register may import.** Every `register.ts` loads with the shell's entry, before first
paint, and so does everything it imports statically. A register imports only what registration
needs: ids, paths, titles, small icons, commands, and the components the first screen renders
(sidebar sections, toolbar items, the details pane's section). A page that is not on the first
screen is a `lazyRouteComponent(() => import("./Page"), "Page")`; a dialog or overlay opened by a
tap loads its heavy part with `React.lazy`, its Suspense fallback the same frame the person
already sees. Heavy libraries (the Markdown pipeline, yaml, @noble/curves) stay behind the
feature that uses them: never reach one from the entry through a shared hook or barrel. Check
with a build: `apps/bot-web/dist/index.html`'s entry script and `modulepreload` links are what
a cold load fetches. `@open-bots/bot-kit` declares `"sideEffects": false`, so a bot-kit module
must not do work at import time.

## Routes

Code-based TanStack routes. Parent on `shell` (inside the 3-pane frame) or `root`
(full screen, e.g. `/pair`). Never import `app/router` from a feature (import cycle).
Pages start with `<PageHeader title=… actions=…/>` and `<PageBody>` from `~/app/shell/PageHeader`
(52px top bar; on phones a floating 44px back button and details toggle).

## Route ownership

Every path has one owner; two features registering the same path fail
at startup. `/bots/$slug` belongs to the **chat core** (Bot home chat), `/rooms/$slug` to group
chats. System pages under them use reserved segments (`RESERVED_SEGMENTS` in
`app/shell/selection.ts`: `new`, `import`, `export`, `templates`, `archived`, `hidden`,
`settings`, `search`, `pinned`; the list itself is bot-kit `domain/slug.ts`), e.g. `/bots/new` for the
Bot lifecycle feature. Bot and room slugs never use them: bot-kit `uniqueSlug` for Bots, the
launcher's `roomSlugOf` for rooms (a group chat named "New" is `new-2`). A new fixed word right under
`/bots/` or `/rooms/` fails `app/routeWords.test.ts` until it is on the list. A Bot folder made by
hand with a reserved name (`new`) is still a Bot, and a room saved with a reserved slug before that
rule still opens: their addresses carry a `~` first (`/bots/~new`, `/rooms/~new`; bot-kit
`slugSegmentOf`), which no slug has, so they never open the system page. Build links with
`botPath(slug, rest?)` / `roomPath` or TanStack's `params`, never by hand; every `/bots/$slug…` and
`/rooms/$slug…` route takes `params: BOT_PARAMS` / `ROOM_PARAMS` (`routeWords.test.ts` walks every
Bot route with `~new`). Pushes and chat-app links use bot-kit notify `botPath` / `botSegment`. To
add a page "under" a route you do not own, register a flat shell route with the full path
(`/bots/$slug/memory`, with `params: BOT_PARAMS`); never nest into another feature's route object.

## URL conventions

**URL conventions** (the shell derives its selection from them):
`/bots/:slug` a Bot, `/rooms/:slug` a Room, `/threads/:environmentId/:threadId` a raw T3 thread.
`useShell().selection` gives `{ kind: "bot" | "room" | "thread" | "none", … }`.

## Sidebar sections

`slot` `top` (under the header), `main` (the scrolling roster),
`footer` (desktop/tablet bottom; on phones they move into the account sheet). The roster never
swaps out: Settings is a modal with its own nav (below). `order` 0-99 is
reserved for core; features use 100+. Use `SidebarSectionHeading` (hidden on phones, like the
mockup; `app/shell/SidebarSectionHeading.tsx`: 12px medium faint, 22px above, 8px below); the
roster shows its headings once the sidebar holds more than one group, a section of the user's or
Rooms below the Bots (bot-kit roster `showsSectionHeadings`), and Rooms gets its own. Groups are
T3's `SidebarGroup` (bot-ui `components/sidebar`), no hairline. Footer rows must be
≥44px on phones (`max-md:min-h-11`). The `top` section is search's: at rest three 36px circles on
`--pill` (This computer `sidebar-computer`, a menu of the saved computers with "Add a computer";
Search `sidebar-search-open`; "+" `toolbar-new-bot`); Search opens today's field in place. Rows
(roster `RowBody`, `rowView.ts`; shell design §2): 56px, no gap between them, a 36px face whose one
corner badge carries the state (needs you, working, failed, the waiting-on-you ring, else the
primary's star), the name 14/18 medium and ONE preview line 13/18; unread adds the time at the
name's end and an 8px dot at the line's end. A row whose name hasn't loaded draws a placeholder,
never its slug, and no preview names a Bot by its slug. Rows skip off-screen layout
(`content-visibility:auto`, `contain-intrinsic-size` = `ROW_HEIGHT`). The owner row (`account.row`, 900): your face opens the
account menu (`AccountMenu.tsx` `AccountRows`, bot-ui's menu on the popover surface: a head with you and
"OpenBots on {computer}", then Usage › with the plan meter, Finish setting up while something keeps Bots
from running, the `account` slot's rows (Hidden Bots), Pair a phone (`PairPhoneDialog.tsx`: Settings ›
Computer's QR and code in a dialog right there, renewed a minute before it runs out), Help › (Keyboard
shortcuts, About), Settings, Disconnect this browser); beside it one Connect apps pill (`connect-apps`) that
fills the row, with the first three featured apps not yet connected as 16px marks (none once all are). The theme is in Settings and the palette. On phones the
account sheet (`AccountSheet.tsx`) draws the same rows (`AccountSheetRows`), the other features' account rows
included. Footer order: 800 `bots.new-rail` (the rail's New Bot, `rail-new-bot`), 900 `account.row`. Hidden
Bots (`bots.hidden`) is an `account` slot row at 110, shown only once a Bot is hidden.

## Toolbar items

**Toolbar items** (`toolbar`): buttons in the roster header. `area: "end"` sits by the
search button (brand row on desktop/tablet, right side of the phone home bar); `area:
"start"` is the phone home bar's left slot, where the account feature's avatar
(`account.sheet`, phones only) replaces the shell's default account button. Render them with `<ToolbarButton mode=…>` so they are
28px icon buttons on desktop and 44px floating circles on phones.

## Details sections

**Details sections** (the panel, shell design §5): rendered in the right column (desktop), T3's right sheet
(tablet) or a bottom sheet (phone: `{Name}` and Done), each with `variant="panel"`; `when(selection)`
filters them. Two are registered, one per selection, each `bare` (no heading of the pane's own). A
Bot's is the Bot panel (`details.bot`, `features/details/BotPanel.tsx`, shell design §4): the face
(on the computer it opens the avatars unit's picker card in its place, `bot-panel-avatar`, Done `bot-panel-avatar-done`; a tap saves through the edit
form's path, `useAvatarSave`), name and role, then three tabs (`bot-panel-tab-details|computer|advanced`).
Details: Waiting for you (`details-needs-you`, from the sections' reports, `features/details/fold.tsx`
`useDetailsAttention`), Routines (`details-routines`), Works with (Model `works-with-model`: the model
picker in place, `BotModelPicker`, This Bot saved through `switchBotModel`; Fallback `works-with-fallback`:
`features/bots/BotFallbackPicker.tsx`, the same picker without the Bot's own model, saved to BotState.fallback through
`setFallbackBySlug`, test ids `bot-fallback`, `fallback-picker`, `fallback-none`; Apps `works-with-apps`) and Library (Chats from two chats, `library-chats`; Files `library-files`).
Computer: the Computer tab (`features/details/ComputerTab.tsx`, shell design §4.1:
`computer-tab-view` with `data-state` loading/unavailable/off/unready/idle/live; the live page on the one stream per
Bot `features/details/screenHub.ts` shares with the Computer page, only while seen; Take over / Give back, back,
forward, reload and the address, Full screen (the Computer page), Close; its tabs, sites, sign-ins and downloads a
tap away; `computerLive.ts` is what the tab and the page share). Advanced: This Bot, Access, Reach it from, In the
sidebar and Actions (`advanced-<page>` rows; `open-duplicate`, `open-export`, `toggle-hidden`, `open-delete`).
A row opens its editor as a sub-page (`bot-panel-subpage`, `data-page`; `features/details/panelPages.tsx`),
with Back (`panel-back`) and its title (`panel-page-title`) in the panel's header row
(`app/shell/DetailsPane` `DetailsPanelLead`, `DetailsPanelTools`: Share, `panel-share`). Esc pops a sub-page,
then closes the panel. Where the panel is (tab, sub-page, Duplicate or Delete open) is one store,
`features/details/panelNav.ts`: `setPanelPlace`, `requestPanelPlace` (opens the panel once the Bot's
chat is on screen, `PanelOpener`), `placeOfSection` (an old `?section=` id to its sub-page). Unsaved
edits in a form part hold Back, Esc and a tab switch (`registerPanelLeaveGuard`, UnsavedGuard `ask`).
What the panel mounts from units S2, S4 and S6 is `features/details/mounts.tsx` (S4's picker and S6's tab mounted; S2's
Share is a stand-in until it lands).
A room's (`rooms.panel`): Members and the foot (`details-safety`).
The panel exists only on a Bot's routes and in a room, closed until opened (`app/shell/panel.ts`): the
desktop column remembers an open choice (`openbots:details-open`), ⌘\ shows it at once, a click fades it
in (150 ms), and pages without one have no toggle. Its header holds Close (`details-close`), and on a Bot
Share or a sub-page's Back and title; a room's settings open from `room-panel-settings`.
Anything that opens it calls `setDetailsOpen(true)` (e2es: the toggle,
`[aria-label="Toggle details"]`, or ⌘\).

## Bot settings

**Bot settings are the panel's** (shell design §4). `/bots/$slug/edit?section=<id>`,
`/bots/$slug/duplicate` and `/delete` stay routes (`features/bots/BotSettingsPage.tsx`): each asks the panel
for the same editor or dialog (`placeOfSection`: profile, rules → Permissions, apps, computer, routines →
Details, helpers, pages, skills, usage → Notifications, memory, files, chats; none → Advanced) and closes over
the Bot's chat. The edit form (`features/bots/EditBotPage.tsx`) is split by `part` (Profile, Instructions,
In the sidebar, Read replies aloud: `BotForm` `part`), each saving the whole form through planEdit and
saveBot. Routines, Helpers, Pages and Skills open with the card bot-kit `abilityLine` words
(`features/details/abilityPages.tsx`): what the ability is, whether this Bot has it (Claude Bots only, while the
launcher's `t3Guard` is `ok`; skills never), and whether its permission level makes it ask first, with a link to
Permissions; no per-Bot switch exists for any of them. A section titled like its sub-page doesn't say it again
(`PageTitleContext`, details `ui.tsx` `PaneSection`). `revealDetailsSection(navigate, slug, id)` (lib/connectors)
still opens the panel at a page through the route. A room's gear opens
`/rooms/$slug/settings` (`room-settings`).

**The model picker** (shell design §5, unit S4): `features/bots/BotModelPicker.tsx` on bot-ui
`chat/ModelPicker.tsx`. It offers `useBotProviderChoices` as `pickerGroups` (providers.ts): only models that
resolve here, a Sign in row for a provider found but signed out and a Set up row for one that isn't ready, both
today's flows (`signInTarget`: Claude's is setup's Connect Claude card, also when nothing is connected; Codex's
is Terminal or Settings' Codex row). Search ranks every provider's models together (T3's `rankModelPickerSearch`
through the adapter). The effort menu shows a model's reasoning levels (adapter `ProviderModelView.effort`, from
T3's reasoning option); the choice is the model's T3 `ModelSelection.options` (`ModelRef.options`), kept in the
project default and the Bot's chats, never in BotState. This Bot hands the model to the host; Every Bot also sets
the starting model and moves the Bots on the old one (`planModelChoice`, `applyEveryBot`), asking first when more
than one would move. A newly picked model starts on the default effort (bot-kit prefs `DEFAULT_BOT_EFFORT`,
medium, wherever the model takes that level: `withDefaultEffort`); re-picking the model a Bot runs on keeps its
effort. The starting model for new Bots is bot-kit `pickNewBotModel` (Claude Sonnet 5.5 at medium unless the
owner chose; `prefs.defaultModel` may store an effort, `PROVIDER_EFFORT` for "Default effort" picked on purpose).
Settings › Starting model shows it as "Claude Sonnet 5.5 · Medium" (`startingModelLabel`) with the effort menu,
and counts the Bots on another model or effort of that instance (`botsOffStartingModel`) with one tap that moves
them through `switchBotModel`. A pick on the panel (model, effort, fallback; Every Bot's followers too) shows at
once and is saved behind it (`lib/bots/picks.ts` over `pickHolds.ts`, T3's branch-picker hold): one save at a time
per Bot, the last pick wins, a failed save puts the old value back and says so. A message sent meanwhile, and a new
chat, wait for that save (`modelPickLanded`), so they run on the model the pill names. The Bot panel's Details › Model row mounts it; the Fallback row below it has its own
picker (`BotFallbackPicker`, `SHOW_FALLBACK_ROW`, docs/design/fallback.md). Test ids `bot-model`, `model-picker`, `model-picker-search`,
`model-picker-model` (`data-instance`, `data-model`), `model-picker-effort`, `model-picker-scope-every`.

## Commands

**Commands** appear in the ⌘K palette and may declare one chord: `mod+k`, `mod+shift+l`,
`alt+h`, `ctrl+tab`, `?`, `mod+\`. `mod` = ⌘ on macOS, Ctrl elsewhere. `ctrl` is Control
everywhere. Matching is T3's (`@open-bots/t3-adapter/shared/keybindings`
`matchesKeybindingShortcut`): letters by the typed key or, when Option types another, the
physical one; digits and punctuation by the physical key, so `?` is Shift+Slash. A chord's
identity is its `KeyboardEvent.code` (`canonicalChord`, e.g. `mod+shift+KeyL`): the startup duplicate check and the
`?` sheet's browser notes compare it. Plain-key chords (`?`) never fire while
typing. A shortcut may also be a short sequence of plain keys, `"g h"` (each next key within
1.2 s). With a chat open and nothing focused, a character no shortcut takes goes to the message
box (`useGlobalShortcuts`, on `window`); a `g` there waits for its next key, and one that finishes
no sequence goes to the box after the `g`. A card that offers letter keys (the first run's jobs, a
question's A, B, C) listens on `document`, which a key reaches before `window`, so it takes its
letters first, whichever mounted first. The address names the next chat before that chat is drawn, and its
box can still say "Loading…": what is typed meanwhile is held for that chat (`app/shell/typedAhead`, on
`window` in the capture phase) and put in its box as it opens, after its draft; the chat being left takes
no key, so Enter there sends nothing. Held words are one chat's at a time (typing for another lets them go),
live in the page's memory only, go with a sign-out, and outlive their chat being on its way by a minute
(`connection/heldWords`): a chat that turns out archived or offline never shows them later than that. What an
input method (Chinese, Japanese) composes in that moment can't be held: it stays in the chat being left, as its
draft, never sent. Duplicate chords, and a sequence overlapping another shortcut (`g` vs `g h`), fail at
startup. Taken: `mod+k` palette, `mod+b` roster sidebar, `mod+\` and `mod+shift+i` details,
`mod+,` settings, `mod+shift+l` theme (Light and Dark swap, so do Warm and Black), `alt+h` and `g h` home, `alt+arrowup`/`alt+arrowdown` and
`ctrl+shift+tab`/`ctrl+tab` previous/next Bot, `mod+1`…`mod+9` the sidebar's Bots, then group chats, 1…9, `mod+[`/`mod+]`
back/forward, `mod+i` the message box, `mod+/` and `?` shortcut sheet, `mod+n` New Bot (bots), `mod+d` Dictate (voice, not in the palette), `mod+f` find in chat
(only while a chat is on screen, else the browser's find). Reserved for chat:
`mod+.` Stop, Enter/Shift+Enter in the composer. Browser tabs never deliver `mod+1`…`9`,
`mod+n`, `mod+t`, `mod+w`, `ctrl+tab` (an app window does); the `?` sheet notes it (roster `browserReserved`).
Optional `icon`/`detail` render before/after the palette title and `description` under it (a
message's snippet); `palette: false` keeps a
shortcut out of the palette (a second key for a listed command); `whileTyping: false` keeps
even a mod/alt chord from firing in a text field (⌥↑/⌥↓ and ⌘1…9 do this). The `?` sheet
renders `app/shell/ShortcutList` (`shortcutSheet.ts`: one row per title, numbered series collapse to
"1–9"); Settings › Updates › Keyboard only points at the palette and `?`.

## The empty palette

**The empty palette** is Grok's short list (docs/design/grok-visual-gap.md §9): `placement: "top"`
sources (every Bot in sidebar order, its face, last message and ⌘1…⌘9), then only commands with
`rest: <order>` (Actions: New Bot, New group chat, Connect apps, Keyboard shortcuts, Check for updates;
Settings › each section). Everything else appears once the user types.

## Dynamic palette entries

**Dynamic palette entries** (`paletteSources`): `useCommands` is a hook the palette calls on
each render (read atoms, return a memoized array), e.g. a row per Bot or "Run
<routine>". Their ids are namespaced `<source>:<id>`; a `shortcut` on one is shown and works
inside the palette only (it must be a registered command's key: the Bots' ⌘1…⌘9).
`placement: "top"` lists them first and in the empty palette, "bottom" sources only once typed;
`emptyLimit` caps them until the user types; with a query
everything ranks by bot-kit `search` (`fuzzyScore`). A source with `matchesQuery: true` (the
search feature's Messages) gets the query in `useCommands(query)` and returns only what matches:
never fuzzy-filtered, listed after everything ranked; `useStatus(query, { messagesOnly })` adds
a line ("Searching messages…"). A quoted query (`"invoice"`) lists only those sources (bot-kit
`parsePaletteQuery`).

## Overlays

**Overlays** (`overlays`): components mounted once in the shell outside every pane, for
dialogs that commands open and small live stores commands read (the roster's shortcut sheet,
Stop all confirmation, `currentRoster()`). Render nothing until needed.

## Route modals

**Route modals** (research 29 WP6, T3 #24847): a route opens as a large modal over the page that
opened it when it says `staticData: { modal: { behind } }` (`app/shell/appModal.ts`; no path list).
`behind(params)` names the page behind it when it is opened cold (Settings: `{ path: "/" }`; a Bot's
settings: `{ path: "/bots/$slug", params }`), which is also where closing lands then. Its component
renders bot-ui `AppRouteModal` (adapted from T3, `[data-app-modal]`): Settings, a Bot's settings and
a room's settings through one Grok-shaped frame (`features/settings/SettingsNav` `SettingsModalFrame`:
the sections' nav, the page, the footer). Phones full screen with the modal's name, a 44px close and
the chips, no Back. New Bot has a frame of its own. Every close is the one 36px round control-filled close
(bot-ui `dialog.tsx` `CLOSE_BUTTON_CLASS`). Esc, the X, the backdrop and
Back land on the opener (a history step, no new entry). Section links `replace`. Esc closes only the
top layer (a palette opened over the modal closes first, even while still entering).
The shell keeps the page behind: **`mainHosts`** (registry) are pages the shell renders itself in
the main pane, in place of the Outlet, so they stay mounted under the modal (Home, the Bot chats,
side chats, rooms, raw chats); their routes keep path and params with
`component: hostedPage(preload)` (`app/shell/mainHost.ts`) and the host gets `params` as props
(never `useParams`). Under the modal the frame is `inert`, the selection and panel are the page
behind's, and `useInBackground()` (`app/shell/BackgroundChat.ts`) is true: a hosted page's window
keys (⌘. Stop, ⌘F's registration), message links and `<Navigate>` redirects stand down. **"Which
page am I on" reads `useShell().pathname`** (the shown page: the chat behind a modal), never the
router's location (active rows, the voice stopper, presence's watched chat `features/pwa/watchedChat`,
the reach banner, the intro sender); `app/shell/shownPathname.test.ts` fails on a new router read
until it is listed with its reason. Other pages unmount (an empty main pane behind the modal).
Global shortcuts fire there only with **`inModal: true`** (the palette, the theme, the `?` sheet):
an allowlist, so a new command stays off the page behind it by default.

## Settings

**Settings** (`features/settings`; docs/design/shell/README.md §7, settings-plus.md §1) is one route
dialog, 920×640 at most on `--dialog` (`SettingsFrame` in `SettingsNav.tsx`; full screen on phones,
the search then chips for the pages). Its side list is bot-ui's `SettingsSidebarNav` (T3's, adapted):
a search field over every titled row (`searchSettings`, bot-kit `fuzzyScore`; Escape clears it before
it closes the dialog), then three groups: You (General, Notifications, Voice where this browser can
speak or record, `shown.ts`), Your Bots (Models and usage, Permissions, Channels, Computer), This app
(Updates, Advanced). A page item may carry a status (`pushAttention.ts`: Notifications while this
browser isn't allowed to push, read live through lib/webpush `usePushPermission()`, which the
Notifications banner `PushBanner.tsx` and the device row read too). Each page has a one-line subtitle (`usePageSubtitle`).
Notifications' quiet hours are the day line (bot-ui `DayLine.tsx` over bot-kit `notify/dayLine.ts`,
mounted by `QuietDayLine.tsx`): every drag, key and field writes the same `quietHours` patch ("HH:MM"), and every time shown is in the app's own clock (`clockWords`). The two
times sit beside the switch where the row is 36rem wide and under its text where it isn't (`rows.tsx`
`Row` `beside`: a container query on the row, so the dialog's width decides).
Rows another unit still builds (chat width, motion) are in `sections.ts` with `until`, hidden until their
unit flips `LANDED` (`usage` and `desktop` have: Models and usage opens with Usage, `account/PlanCard.tsx`
`UsageSummary` over `usePlan.ts` `useUsageForecast` and bot-kit `usage/forecast.ts`, whose numbers
[usage-forecast.md](usage-forecast.md) explains, then Limits, `PlanRings`, a ring per plan window drawn with
bot-ui's `MeterRing` from `ContextWindowMeter`; General ends with the Desktop app group,
`DesktopSettings.tsx` over lib/desktop `desktopSettings`, only inside the desktop app: its rows carry
`only: "desktop"` and a browser's search, palette and links never see them; `proactive` has: the Morning brief and Check-ins rows, `ProactiveSettings.tsx`, sit in the Quiet hours group; `voice` has: `VoiceSettings.tsx`, below); their pieces mount through stand-ins named as settings-plus §5 names them
(`later.tsx`; SP2's day line and banner have landed). Its blocks are `rows.tsx`: `Section` (a 12px label over a `--group`),
`Row` (an optional 32px icon tile), `SwitchRow`, `Segmented`, `Fold`, and the ghost select class
`SELECT`; `settings.css` makes buttons pills inside it. Settings › Advanced › Sidebar order is bot-kit
prefs `roster.sidebarOrder` ("recent" | "yours", this device), passed to `buildRosterView` by `useRoster`.
**Settings › Voice** (`VoiceSettings.tsx`, settings-plus §1.8) is this browser's own, in localStorage
`openbots.voice-prefs.v1` beside the consent document (`features/voice/voicePrefs.ts`): the reading
voice (bot-ui `VoiceTiles`, four tiles for the speech language, `voiceChoices.ts`; a Bot's own voice
still wins, and one missing on this device falls back to it), Speed (rate 0.85 / 1 / 1.2,
`readAloud.ts`), Every voice on this browser, the dictation Language (bot-ui `SpeechLanguageSelect`,
T3's adapted: the server model's languages when it reports them, else the browser's), the Microphone
(`microphones.ts`; one that isn't plugged in falls back to the default through bot-ui
`voice/requestMicrophone`, T3's; Test is T3's `MicrophoneTest`, adapted) and Send when you let go
(`releaseSend.ts`, a pure state machine: only a held ⌘D, let go, that wrote words, sends, through the
composer's own send passed as `onReleaseSend`). An audition (`toggleAudition`) is one more reading
key: another replaces it, and leaving the page stops it. A Bot's own voice (its panel › Advanced ›
Read replies aloud, `features/voice/VoiceRow.tsx`) is the same tiles two to a row: "Same as
Settings" first (BotState `voice` null), then three voices by the same `tileVoices`, then the same
Every voice fold (`EveryVoice.tsx`); its play is the same `toggleAudition`, stopped when the sub-page
or the panel closes, and the choice saves with the form's Save.
**Addresses** (`sections.ts`): `/settings#<section>`, `/settings?row=<row>#<section>`, and the older
`/settings#<row>` (#handoffs, #devices, #phone…) all resolve through `settingsTarget`; `settingsLink(id)`
writes one. Every row a link can name is in `SETTINGS_ROWS` with its page (and a palette title:
the palette lists "Settings › <section>" and, once you type, "Settings › <row>", from `register.ts`).
A row's DOM `id` is its row id; the page scrolls to it, focuses it and rings it once (`reveal.ts`).
Never give an element inside Settings a section's id (the browser would scroll to it on open).
The accent is bot-kit prefs `accent` ("bot" | "neutral"). The old `chat.tintedBubbles` switch is read
once, for a browser upgraded from a release (v0.5.0 and older, whose default was on): its `false`, in
a document with no `accent` and no `welcome.openBotAt`, reads as "neutral" (`legacyAccent`), and the
next write stores the accent. Elsewhere it is not read (unreleased builds of 2026-10-20 to 11-09
stored a default `false`). Spellcheck is
prefs `spellcheck`, set on `<html>` by `~/lib/prefs`.

## A button whose action is under way

A bot-ui `Button` that waits on its own action says so with `busy` ("Creating…": `busy={saving}`),
and keeps `disabled` for "nothing to do" (`busy={saving} disabled={!dirty}`). A busy Button is
`aria-disabled` and `aria-busy`, ignores every click and key press (no second create, no form
submitted), and keeps the keyboard focus: a `disabled` one loses it (Chrome blurs it, and Tab starts
again at the top of the page). A Button turned `disabled` while it has the focus (its press finished
and left nothing to do) does the same until the focus moves on. theme.css's `disabled` variant
draws both as disabled. A browser script that waits for a Button to be pressable checks
`:enabled:not([aria-disabled=true])`, not `.disabled === false`.

## Shell controls

**Shell controls** for components and commands: `useShell()` → `mode`, `selection`, `pathname` (the shown page's), `modalOpen`,
`openPalette`, `toggleDetails`/`setDetailsOpen`, `toggleSidebar`.

## The chat

**The chat** (`features/chat/`) owns `/bots/:slug` (the Bot's pinned home thread; the Bot is
the project whose folder is named by the slug, identity from its `bot.json`) and renders the
same `ChatView` at `/threads/:environmentId/:threadId`. Three layers, keep them apart:
- adapter `t3.thread.chatAtom(env, thread)` → `ThreadChatView` (typed `ChatItem`s with an
  `unknown` fallback, pending approvals/questions from runtime requests, run activity, queue)
  plus the commands: `send` (dispatch `start`/`steer`/`queue`; one T3 start-turn with the
  images inside, so T3 orders it with a Stop; images T3 would refuse fail first,
  `imagesRefusal`; `sendFailure` reads a failure as "refused" by T3, "not-sent" (failed before
  the dispatch: storing images, connecting) or "unknown" (the answer was lost; T3 upserts
  messages by id, so a copy is never refused). bot-web queues only a steer T3 refused, keeps
  the text with the real reason for "not-sent", only says it can't tell for "unknown", and a
  new message's Retry sends the same message again, images included (its message id, and its
  command id unless T3 refused it, so T3 replays a try it took; one try at a time); only for
  sends, never for commands T3 can fail after saving), `interrupt` (holds the queue, then answers `cancel` to the stopped run's live
  approvals: T3's Claude adapter leaves them pending; the view also reads a live request still
  pending on an ended run as closed, `requestEndedWithRun`, flagged `requests[].leftOpen`, and
  the chat closes each in T3 once with `closeLeftOpen`, per tab and across tabs: `leftOpen.ts`),
  `resumeQueue`, `cancelQueued`, `steerQueued`, `respondToApproval` (refuses `acceptAlways`,
  and `acceptForSession` unless `@open-bots/t3-adapter/policy` allows it: an allowlist of
  native-linked commands, file edits, Claude built-ins and T3's own tools that say what they
  run; a Claude Bot's file change is allowed by the launcher only, once no command runs,
  `t3.thread.heldEdits` for what its card says meanwhile (`heldCards.ts`); "Allow edits this session"
  is kept there too, `useEditGrant.ts` for the chip and feed, FOUNDATION.md §11k), `answerQuestion` (refuses answers that remember a permission, for every ACP form
  elicitation), `dismissQuestion`,
  `answerSecret`, `loadEarlier`, `getItem` (full tool input over 16 KB), `setModel`,
  `setRuntimeMode`, `markVisited`, `markUnread` (T3 `thread.mark-unread`; needs a finished
  run), `attachmentUrlAtom`, and `fetchPreview` (a thread's newest visible message, once: it
  mounts the thread state, waits until live, reads it and unmounts; T3's shell rows never carry
  message text, so roster status lines of idle/unread Bots on screen use it, cached per
  `latestRunCompletedAt`; with `pendingRequestId` it also says what a waiting Bot's request is
  about, `pending`, via policy `pendingApprovalTarget`, for "Wants to use Notes"; visitedAt for `markVisited` is the shell row's time, bot-kit
  `visitWatermark`, never the browser clock);
- `@open-bots/bot-kit/chat`: `createBotFeedDeriver()` turns it into `BotFeedRow`s (bubbles,
  "Worked for Xs ›" folds, chips, cards, drafts, the one pending row), plus pure helpers
  (connector tool names/classes, drafts, approval buttons, question drafts, composer keys);
- `@open-bots/bot-ui/chat/*`: props-only renderers (`FeedRows`, `Cards`, `BotAvatar`,
  `AppTile`, `ChatCard`, `DockAlsoWaiting`) and T3 copies (`WorkLog`, `HtmlRenderFrame`, `ComposerBanner(Stack)`;
  `markdown/BotMarkdown`, where a single newline is a line break unless `softBreaks={false}`).
- The decisions dock (simplify-v04 change 5, `features/chat/DecisionDock.tsx`): bot-kit
  `splitDecisions` takes every card that waits on you (a live approval or draft, an answerable
  question or secret, a handoff or answer the ledger says waits for the owner) out of the feed and
  onto the composer's top edge as ONE card on T3's banner parts (`DockFrame`:
  `ComposerBanner.Attachment > Root`; research 29 WP4: T3 deleted the peeking stack, #25401), with
  `1 of N` and the rest in words on a line above it ("Also waiting: Edit notes.md and 1 more · Show",
  bot-kit `alsoWaitingText`, bot-ui `DockAlsoWaiting`, test ids `dock-also-waiting`,
  `dock-also-waiting-show`; RoomDock names the asker, "Run a command (Writer)"); no hover-expand;
  Show and a card link bring a card to the front (`DOCK_FRONT_EVENT`). Never import
  `ComposerBannerStack` in bot-web (`dockImports.test.ts`): use a copy's parts, not its layout. Approvals render
  bot-ui `PendingApproval` and questions `PendingUserInput` (hand ports of T3's composer panels);
  the other cards render as in the feed without their frame (`DockedCard`). A question's look is
  shared with the feed's `QuestionCard` and the first run's card (bot-ui Cards `QuestionHead`,
  `QUESTION_ROW`, `QUESTION_KEY`, `QUESTION_CARD`; a last "Something else" row, `question-other`,
  opens its field). With nothing typed it takes the focus as it arrives, so its letters pick; other
  keys on a card go on to the composer (`forwardTyping`). A half-answered card is kept in this
  browser by request id (`keptQuestion` / `keepQuestion`) until answered. Deny and Allow once
  stay visible (bot-kit `splitApprovalActions`); the session grant and Always allow (its scope in
  its label, `alwaysAllowLabel`; Enter on it does nothing, `refuseEnter`) go into "⋯". A card that
  just came to the front can't be answered for `DOCK_SETTLE_MS` (400 ms: a double tap never answers
  the next one unseen); Show walks the cards in the order they came; tall cards scroll within the
  room the dock measures (header to composer, the visual viewport). Unlike T3, the composer stays
  usable while a card waits. **Deny and send** (research 29 WP7, T3 #21503): while a running turn
  waits only on approvals and drafts, the send button says "Deny and send" (bot-kit
  `REDIRECT_SEND_LABEL`, `redirectsSend`); once words are typed, a line under the field says what a
  send denies when a send leaves another card, a handoff, waiting ("Sending denies Run a command",
  `RedirectTargets`, `redirectDeniesLine`), and on a phone always (below).
  Enter runs useChat `redirect()`: it declines each card the adapter's `redirectPlan` names (live
  cards minus any the edit grant would allow, `editGrantCandidate`, any that wait under the owner's
  own Allow, or a grant of an older tab has claimed,
  approvalClaims `heldByGrant`) through `respond` (the user's claim, the adapter's gates, the codex
  gate unchanged, rules' `afterUserAnswer`), one at a time, then steers the message in (queues when
  a grant still holds a card; `REDIRECT_QUEUES_ON` is the per-provider fallback, empty). It only
  ever denies; a failed Deny, a draft changed meanwhile ("Your message changed, so it wasn't sent.")
  or a new card or question sends nothing (cards already denied stay denied) and the composer
  keeps the words; a denied draft's message carries its edit id (`editOf`, "Asked for changes" on
  every device). On a phone, once words are typed, `composer-redirect-hint` says "Sending denies the
  waiting request" (no ⌘↵ there: Deny-only by design). A question or a secret request in
  the dock, Edit, and ⌘↵ keep the old path: the message queues (a steer would close the card
  unanswered) and the dock says "Sent. It reads this after you answer." This is the owner, present,
  choosing to say no; the launcher's away decliner ([routines.md](routines.md), "Declined while you were away") is the
  separate path for cards nobody is there to answer. A finished turn folds behind "Worked for" on
  T3's WorkLog row (bot-kit `foldsWithTurn`: "Allowed once", your answers, memory updates and the
  server's restart note fold; a failed step, a deny, anything a rule or grant allowed, routines and
  provenance never do), and consecutive steps sit behind T3's summary line (adapter
  `summarizeWorkSteps`). Batch approvals (research 25 §5 #8): bot-kit `groupDecisions`
  (batches.ts) makes consecutive file changes, or sends through one app, of one run and chat one
  `BatchApproval` card (bot-ui; ≤ `BATCH_MAX` 20 each, a lone item stays its own card; never
  commands, deletes, app writes, a Deny-only or still-loading item, or a draft whose destination
  needs View full request). DockBatch.tsx answers its items one by one through FeedRow.tsx
  `respondToApproval` / `respondToDraft` (the single cards' path), unticked rows denied; a draft a
  single card would make you confirm starts unticked with its warning; the answered card stays
  with each row's result until Done. Fake agent: `/script batch` (`together` steps ask at once).
  Test ids: `decision-dock` (`data-count` decisions, `data-cards` cards), `[data-dock-item]` (its row's
  `data-row-key`; `batch` for a batch), `dock-count`, `approval-target`, `approval-more`, `always-allow-label`,
  `handoff-more`, `handoff-always`, `step-group`; `batch-card` (`data-batch-count`, `data-phase`
  waiting/running/done), `batch-row` (`data-request-id`, `data-included`, `data-result`),
  `batch-row-include`, `batch-row-toggle`, `batch-row-target`, `batch-row-flags`,
  `batch-row-result`, `batch-plan`, `batch-summary`, `batch-allow-all`, `batch-deny-all`, `batch-done`.
  Why it asks: an approval row's `reason` (bot-kit `approvalReason`: T3's prompt when it adds to the
  target; plain, capped 280, never for connectors or the browser) shows under the target on the chat
  card and in the dock as "The Bot says: …" (bot-ui `ApprovalReason`, `approval-reason`). Never judge
  a card safe from its text: T3 often shows a description, not the command (codex-bots.md §6.1);
  pushes and channel pings keep to the kind of thing only.
Real Claude through the pinned T3 (FOUNDATION "Upstream asks" 3-5): reply text arrives whole per
block (the pending row says "Working" until something shows, "Thinking" only for a real thought,
and "Writing" once a thought ends or, on Bedrock where thoughts arrive empty, once the provider
reports a block that showed nothing: `activity.providerReportedAt`), a Stop leaves approvals pending (see
`interrupt`), and a file-change card has only the path (it says the server sent no content). The fake
scripts `memory-edit` and `stale-approval` (`ask.leaveOpen`) cover the cards;
`node scripts/qa/chat-claude-fixes-e2e.ts --web-port N [--t3-port 4801 --control-port 4802 --dev-port 5197] --out DIR`
checks them in headless Chrome on a private throwaway T3 running this checkout's agent (shots at
1440 and 390 in both themes; build bot-web and start `OPEN_BOTS_WEB_PORT=N
OPEN_BOTS_DEFAULT_SERVER_URL=http://127.0.0.1:4801 npm run preview:web`
first). Its image-send and Retry checks drive the app's own client from the page, which only Vite
dev serves: the script starts a dev server of this checkout on `--dev-port` for them and stops it.
QA without the lifecycle UI: `node scripts/qa/chat-bot.ts --root <scratch> [--slug … --name …]`
makes a Bot on :4773 (`--cleanup <projectId>` removes it, `--fill <threadId>` adds history).
Rendering guide: `docs/research/14-t3-chat-implementation-guide.md`.

### The / menu's provider commands

After the chat's own actions the `/` menu lists the provider's commands (`provider.slashCommands`)
and the person's skills (`provider.skills`, from disk). `providerMenuCommands` in
`features/chat/composerExtras.tsx` drops `/clear` and `/compact` where Start fresh and Tidy up are
offered, and every name in `UNLISTED_PROVIDER_COMMANDS` for that provider's driver: a command that
(i) writes a file outside the chat, (ii) prints a home or internal path, or (iii) changes the Bot's
own instructions or settings. Every other command stays, also one OpenBots has no word for. The
list is a list, not a gate: a command typed out in full still goes to the provider as before.

Matching is by the command's name within the provider's command list, never the skills list, so a
person's skill of the same name stays. The command list itself carries no source (name,
description, argument hint only): a command file of the person's own that took a built-in's name
would be hidden with it.

What each of Claude Code's commands does in a Claude Bot's chat (Claude Code 2.1.351 on the stub
stack, each picked from the menu and sent, some also with an argument; files compared before and
after under the launcher's state and the server's home):

| Command | In a Bot's chat | Rule | Menu |
| --- | --- | --- | --- |
| `/goal` | "No goal set. Usage: /goal <condition>"; with one, Claude keeps working toward it | | listed |
| `/usage` | One line about the subscription | | listed |
| `/code-review` | A reply, through a helper | | listed |
| `/context` | A context table with the full paths of the Bot's CLAUDE.md, AGENTS.md, SOUL.md and others | ii | hidden |
| `/loop` | A reply; repeats a prompt on an interval in this conversation | | listed |
| `/reload-skills` | "Reloaded skills: … available" | | listed |
| `/dataviz` | A reply (a bundled skill) | | listed |
| `/update-config` | Asks Claude to change Claude Code's settings (hooks, permissions, env) | iii | hidden |
| `/verify` | A reply (a bundled skill) | | listed |
| `/debug` | Starts a debug log in the Bots' Claude home and tells Claude to name its path | i, ii | hidden |
| `/simplify` | A reply (a bundled skill) | | listed |
| `/batch` | Asks for an instruction to plan across helpers | | listed |
| `/fewer-permission-prompts` | Asks Claude to add allow rules to the folder's settings | iii | hidden |
| `/doctor` | Asks Claude to fix the setup: trim CLAUDE.md, make auto mode the default, pre-approve commands | iii | hidden |
| `/schedule` | "We're having trouble connecting with your remote claude.ai account…" | | listed |
| `/claude-api` | A reply (a bundled skill) | | listed |
| `/run` | A reply (a bundled skill) | | listed |
| `/run-skill-generator` | Asks Claude to write a skill into the folder's `.claude/skills` | iii | hidden |
| `/plugin-authoring` | Asks Claude to write a hooks module into the Bots' Claude home | iii | hidden |
| `/agents` | "The /agents wizard has been removed…" with the path of the Bots' Claude home | ii | hidden |
| `/auto-mode-setup` | The usage of an apply step that writes rules to user or project settings | iii | hidden |
| `/autocompact` | The window; with a size, writes it into the Claude settings every Bot shares | i | hidden |
| `/color` | "Session color set to: …" | | listed |
| `/config` | The keys; with `key=value`, writes the Claude settings every Bot shares | i | hidden |
| `/output-style` | The styles; with one, writes the folder's `.claude/settings.local.json` and changes how the Bot writes | i, iii | hidden |
| `/effort` | Its usage; with a level, this session only | | listed |
| `/fast` | "Fast mode is not available in the Agent SDK" | | listed |
| `/focus` | "/focus isn't available here yet" | | listed |
| `/heapdump` | Writes a heap snapshot and a diagnostics file into the server's home; prints both paths | i, ii | hidden |
| `/init` | Asks Claude to create or rewrite the folder's CLAUDE.md | iii | hidden |
| `/mcp` | "1 MCP server: 1 connected … Use /mcp in the terminal for details." | | listed |
| `/model` | The models; with a name, this session only | | listed |
| `/__remote-workflow` | An error: only in a remote session | | listed |
| `/workflow-launch-exec` | "… nothing executed." | | listed |
| `/reload-plugins` | "Reloaded: 0 plugins …" | | listed |
| `/rename` | Renames Claude's own record of the session | | listed |
| `/security-review` | Runs git in the Bot's folder and prints git's error or usage text | | listed |
| `/insights` | Writes an HTML usage report into the Bots' Claude home; Claude is handed its path | i | hidden |
| `/recap` | A one-line recap | | listed |
| `/list-agents` | "This session: … No subagents, teammates or other Claude sessions" | | listed |
| `/team-onboarding` | A reply | | listed |
| `/clear`, `/compact` | Start fresh and Tidy up are these, said in the chat | | hidden where offered |

### The feed's window

A long chat renders only the rows near the view (`features/chat/feedWindow.ts`, the rules, pure;
`useFeedWindow.ts`, the measuring; T3's web app virtualizes its timeline with LegendList, which
reuses absolutely placed slots out of message order: our sibling rules, `[data-row-key]` lookups and
the feed's own follow and glide need real order, so the feed keeps its own; from LegendList it takes
the model-first lookup: the list, not the DOM, knows every row). A drawn row's wrapper carries its
key, data marks (`data-joined`, `data-joins-next`, `data-reacted`, `data-message-id`) and margins. A
row more than 1.5 screens from the view keeps only the wrapper, at its measured height, marked
`data-row-empty`, with no children, or no element at all inside a spacer (below); the window moves when the view
comes within half a screen of an end, and shrinks once it reaches 3 screens past the view. Always
filled: the newest 4 rows (the streaming reply, the working line), the focused row, rows pressed or
typed in (Enter, Space: their own state, Show more, an open step group, lives in the row), the rows
Feed's `keep` names (the find bar's match, an opened result), and every row while text is selected
in the feed. Rows never measured fill once (a page of history; at most 400 at a time), so a placeholder's
height is a measured one; a chat opening with more from the cache guesses the rest (the measured
average) and corrects as they fill. When the window moves while you read, the first row in view is
held in place (scrollTop takes its shift; nothing where the browser's own scroll anchoring did it):
the first row in view that has content. Rows that change height with no commit (a chat width
change, a reply folding as it mounts) are held the same way, from the rows' ResizeObserver, before
the frame paints. A 2,000-message chat holds about 40 filled rows, a few boxes of empty wrappers
near the view, and one spacer per other box.

Rows older than the newest 64 sit in boxes of up to 64 (`assignChunks`, `data-feed-chunk`): the
content root holds a few dozen children, so the layout pass each streamed token causes costs what it
does in a short chat (1.6 ms against 0.2 ms a pass in a 2,000-row chat). A row joins a box only while
empty and then stays in it, and a box never splits rows drawn joined (the stylesheet's
`[data-reacted] + [data-joined]`). Code that walks the root's own children (`:scope >`) sees boxes
there; `[data-row-key]` lookups are unaffected. A reply's fold (folded, opened) is remembered by a
hash of its text for 5,000 replies (bot-ui `AssistantBody`), so a row that empties and fills again
is as it was.

A box whose rows are all empty is drawn as ONE spacer (`data-feed-spacer`, feedWindow
`spacerLayout`): an empty `div` of the box's measured height, its rows' keys in `data-row-keys` for
QA scripts. The browser's own work on every frame of a streamed reply (paint, compositing inputs,
hit testing) grows with the elements in the feed, about 70 ms a second at 2,000 empty wrappers
(measured in a trace), and a spacer is one element for 64 rows. The box is measured once (its height
and each row's top in it, `getBoundingClientRect`, so fractional), the commit after it is drawn with
every row empty, and becomes a spacer in a render before that frame paints, so nothing moves; the
layout is used only while the same rows, in order, under the same row above, are all empty, and is
forgotten when the box is drawn as rows again. The rows keep their keys in the window's model:
`placeOf` (a row's top and height, from its element or its spacer and offset) is what the held row,
the window's own span search and `holdAt` read, and the window gives `topOf(key)` and `shown()`
(every row, in order, filled or not; FeedHandle `rows`).

A streamed chunk costs the feed the rows it changed, not every row loaded: bot-kit hands back every
other row as the same object, and each pass over the rows starts from where the new list differs
(`features/chat/feedTail.ts`: `firstChange` compares objects only and reads no row; `createLastMatch`,
`createMatches` and `createIndexByKey` keep what they found in the rows before it). Built on it: the
typing hold, the last row of a kind (your last message, the newest reply, the last failure), the
entrance snapshot (`rowMotion.ts`), your own sends, the file links, and the window's new-row check,
its key index (pinned rows go to `mountedRows` by index) and its boxes (kept as they were while only
rows in the flat tail changed and no box ends at or holds a changed row). A row's element is made only
when it is drawn (`rowElements.ts` returns a getter; `group` asks only for rows outside spacers),
and its joins are read per drawn row (`rowJoin.ts` `joinBelow`). Left per far row: each spacer's
check of its rows' keys (`spacerLayout`). The deriver's own shortcuts are in `bot-kit/src/chat/feed.ts`
(`keepRows`, `patchStream`, `appendReply`); the checks that pick one (`onlyStreamedTextChanged`,
`sameOptions` and the rest) are in `feedChanges.ts`.

So code outside the window never finds a row by a `[data-row-key]` query alone: a far row may have
no element. `lib/feedRows.ts` (`feedRow`, `whenRow`) looks in the page, and else asks the feed that
has the row to draw it (it keeps its content for 3 s, `REVEAL_MS`), the way T3's list scrolls to an
index and waits for the mount. Through it: `lib/cards.ts` (a quote's jump, a card link, a message
link: it jumps straight to a row drawn that way, no smooth travel, and rings it), and the find's ring
of an unpainted match. The find counts a far row's matches by its text from the window's rows
(`find/domFind.ts` `matchIdsInFeed` takes FeedHandle `rows()`), never from the DOM. The "New" line is
always drawn (Feed's and RoomChatPage's `keep`), so a chat opens at it however far up it is. The
first-run card's "am I last" (`FirstRun.tsx` `lastInFeed`) counts a spacer as rows after it. Left on
the DOM on purpose: the arrow keys (the focused row's neighbours and the oldest three rows are always
drawn), the newest rows (never in a box: the pending row, the entrance motion, StarterOffer), and a
quote's rendered text (`renderedText` falls back to the Markdown for a row that isn't drawn). The browser's own find (from its menu)
only sees filled rows; ⌘F / Ctrl+F in a chat is the app's find, which reaches every message.
Group chats (`RoomChatPage.tsx`) use the same window on their own scroller: each line's wrapper
carries its `data-row-key`, and the page calls the window's `afterCommit` after its own scroll to the
newest line. They have no find and no message links.

## The Bot details pane

**The Bot details pane** (`features/details/`) registers the Bot panel (above) and Bot settings' Permissions
(`rules`, with the panel's level control, `PermissionLevel.tsx`), Computer, Routines, Helpers, Pages, Skills and Notifications (`usage`) pages; plus `/bots/:slug/memory` (files, search, edit) and `/bots/:slug/computer` (the Bot's
live browser). Its pure parts are bot-kit `routines`, `memory`, `usage` (`botWeekUsage`) and
`chat` (`routineFeedEvents`, `computerSteps`). Hooks for other features: feed rows carry
`data-row-key` (`request:<id>` scrolls to a card), `requestRoutineDialog({ slug, routineId })`
opens the routine dialog. Real vs
estimated usage, learned-today and the memory write rule: FOUNDATION.md §12. Usage counts every
turn of the week (older ones from T3's full thread record, stopped ones by their last call) and
shows tokens without cache reads, with input, cache writes, output and cache reads apart in the
breakdown (RC-06); `node scripts/qa/usage-backfill-e2e.ts` checks the full-record path on a
private T3.

## The roster

**The roster** (`features/roster/`, sidebar main 100): status as words, never colour alone (a row's
slot, `parts.tsx` `StatusSlot`: the word, else the time; a dot only for unread). Bot sections on desktop/tablet, the phone
home (a grid of six pins, the sixth a "+N" tile to `/bots/pinned` past that, then the recency
list), row actions, the palette's Bot jumps and the navigation shortcuts.
Pure derivation is bot-kit `roster` (`buildRosterView`: sections, pins, `pinnedShown` /
`pinnedMore` with `phonePinLimit`, recent, keyboard `order`; `displayName`; `rosterStatus`, `statusLine`, `statusWord`; `stepRoster`). Commands read the live
roster with `currentRoster()`. Bot data comes from `~/lib/bots` (re-exported by
`features/roster/botData.ts`); pin, hide, section and tag are `updateBotState`, the pin
*order* and section *order* are local prefs. QA: `node scripts/qa/roster-bots.ts --out
<scratch>/manifest.json` makes the mockup's eight Bots in the launcher's Bot root in mixed
states (`--again <manifest> --work a,b` starts long runs, `--cleanup <manifest>` deletes
projects, folders and BotState); `node scripts/qa/roster-e2e.mjs [--t3-port 4881 --control-port
4882 --web-port 5281]` (build bot-web first) makes them on a private stack (scratch state, the
built web app; `roster-bots.ts --placed` stores their placement as BotState) and runs the
keyboard and row-action checks;
`node scripts/qa/shell-truth-e2e.ts [--t3-port 5305 --control-port 5306 --web-port 5316] [--out
DIR] [--keep]` (build bot-web first) checks that the shell says what is true on a private stack:
a failed reply's row in plain words, no server prompt in a row or a chat, no "Waiting on results"
once a reply is in, search's intro hit, the tab title, a missing chat within 3 s, the resizer's ring;
`scripts/qa/roster-screens.mjs --manifest … --out <dir>` shoots 3 layouts × 2 themes beside the
mockup; `scripts/qa/roster-measure.mjs --manifest …` counts the wire cost (WebSocket bytes and
thread subscriptions over 30 s while an unseen Bot replies; browser.mjs `{"wsStats": …}` step).

## Search

**Tasks** (`features/tasks/`, docs/design/tasks.md): `/tasks`, one list of what waits on you, what works
and what finished today across every Bot, built by bot-kit `tasks` `buildTasks` from live browser data
(`useTasks`); a sidebar `main` section (`tasks-nav`, order 60) with the waiting count, ⌥T / `g t`, the
palette's "Tasks". `useTasks().waitingCount` is the page's and the row's count; `useTasks().botsWaiting` (Bots that need you, the launcher's push count) is the tab badge (`features/pwa/PwaOverlay`). Test ids
`tasks-page` (`data-waiting`), `tasks-waiting|working|done`, `task-row` (`data-kind`, `data-slug`),
`task-line`, `task-option`, `task-allow`, `task-stop`, `tasks-empty`, `tasks-next`. E2E: `scripts/qa/tasks-e2e.ts`.

**Search** (`features/search/`): ⌘K's Messages group (a `matchesQuery` palette source over the
adapter's `t3.search`, Bots mapped by project with bot-kit `messageResults`; other projects' chats
only with "Show other chats"), `/bots/search?q=` (the phone home's search field, a sidebar `top`
section, opens it), and results that open the chat on their message through `requestChatFind`
(`features/chat/find/intent.ts`). The chat's find bar (`features/chat/find/`, ⌘F) searches the
DOM of the loaded messages (a row the feed's window emptied counts by its text) (`data-find-text` on user bubbles and replies, buttons skipped), paints
CSS Custom Highlights (`::highlight(chat-find)`, `chat-find-active` in `styles/index.css`; a row
ring where the browser has none), counts newest first, and pages back through the Feed's
`handle.loadEarlier` (the reader's place is kept) until it finds one or the chat's start: 25 pages
per search, step or opened result, and a search that ran out remembers its query and pages no
further on later scans (new rows, streamed tokens) until the query changes or ↑ (the pure
`find/findDecision.ts`). A result's message is found by bot-kit `locateMatchRow` (T3's snippet, "…" cuts off); results show the snippet as plain text (bot-kit `plainSnippet`: T3 cuts it from the Markdown source).
QA: `node scripts/qa/search-e2e.ts --web-port N [--t3-port … --control-port …] --out DIR` on a
private server with the fake agent (build bot-web first; shots at 1440 and 390, both themes).

## Message actions

**Message actions** (research 18 item 10, `features/chat/MessageRows.tsx`, bot-ui
`chat/MessageActions.tsx`, bot-kit `chat/messageActions.ts`): on a desktop each message has a
toolbar beside it while hovered or focused (its time, React, Quote, Copy, Copy link; your own messages Send
again, the last one Edit as a new message), never animated; a finger's or a pen's long press (the
shared hold, `~/lib/hold` `useLongPress` touch-only, timed by `holdMs()`: phones and touch tablets) opens the same in a sheet, with Select text
(which lifts the press on that message: `data-hold` blocks selection on touch screens) and Copy
of the text as it reads. Send again is only on your own messages without images, sends once per
click, and queues while the Bot works; Edit never writes over what the composer holds. Reactions are this browser's only
(`openbots.reactions.v1`, one per message, never sent). A quote-reply waits above the composer
and goes out as Markdown quote lines above the text (`withQuote`; the reply as it reads on
screen, `renderedText`); the bubble shows it as a card (`splitQuote`) that jumps to the newest
message before it holding the quote and rings it (`lib/cards` `scrollToMessage`). A long reply
(over 720px) folds to 440px with Show more unless it was the newest when it first showed (decided
once per row key, so a new reply re-renders no other row); find opens a folded one
(`EXPAND_EVENT`). Settings › Appearance › Accent (`prefs.accent`, "bot" by default): the chat
view is a `data-bot-scope`, where theme.css computes the Bot-derived surfaces again (at :root they
kept the default color). T3 can't rewind a Bot's chat (no checkpoints without git; only its
Claude and Codex adapters roll back), so Send again and Edit always add a message.
**Message links** (`lib/messageLink.ts`): `/bots/<slug>#message=<id>` (a side chat:
`/bots/<slug>/chats/<thread>#message=<id>`). The id is your message's id or a reply's T3 message
id (the assistant item's `messageId`; feed rows carry it as `messageId`, and the reply's item id
also resolves). Every message row has `data-message-id` (bot-kit `linkIdOf`). Copy link
(`message-copy-link`, the sheet's `sheet-message-copy-link`; a Bot's chats only) copies
`location.origin + messagePath(…)` with a "Link copied" toast. Opening one
(`features/chat/MessageLink.tsx` `useMessageLink`, like CardLink: the router's hash, hashchange,
popstate, `openbots:navigated`) waits for the chat to be live, loads older pages until the row is
there (at most `MESSAGE_LINK_MAX_PAGES`, bot-kit `messageJumpStep`), jumps to it with no travel,
rings it (`lib/cards` `scrollToLinkedMessage`: `[data-attention]`, and `data-linked` on the row
until the next link), then drops the hash; not found: `message-link-missing` ("That message isn't
in this chat any more."). Rooms have no links. A failed new message shows Retry
(`user-message-retry`) and Delete (`user-message-delete`: useChat `discardLocal`, nothing sent).
QA: `node scripts/qa/chat-polish-e2e.ts --web-port N [--t3-port … --control-port …] --out DIR
[--shots DIR]` (fake script `long-reply`; 36 checks; a failed send is a page-side WebSocket
failure for one text; headless Chrome here has no colour emoji font).

## Files

**Files** (`features/files/`, docs/hld/files.md): a Bot's chat attaches any file (25 MB; up to 20 a
message, bot-kit files `MAX_FILES_PER_MESSAGE`, tested ≤ T3's 100 through `@open-bots/t3-adapter/checks`;
where each goes is `attachmentRoute`, the same for pick, paste and drop; past 20 a toast, first 20 kept;
a video (mp4/mov/webm) always goes to inbox/: composer `composer-image`, `composer-file` with
`data-kind` image/video/file, `composer-video` the poster; the viewer's `file-viewer-video`): the
composer uploads it into the Bot's `inbox/` on send (launcher `control/files.mjs`, the name the
server makes) and the message names it (`[file] inbox/<name> · <kind> · <size>`, bot-kit `files`
`withFileTrailers`); the bubble shows cards instead (`features/chat/FileCards.tsx`,
`splitFileTrailers`). A reply's links into `out/` (`outFileRefs`) get cards under it from one
lookup by path per chat (`?path=`, never the capped listing). Listings and the upload quota run
under one work budget in the launcher (5,000 entries, 500 folders; `truncated`), so a Bot's
folder of 100k entries can't hold the event loop. Every card, row and page opens the shell's one viewer
(`previewBotFile`; raster images, PDF in a new tab, text, Markdown, CSV) or downloads
(`downloadFile`); `/bots/:slug/files` (the Library) lists out/ and inbox/ by day, newest first
(bot-kit files `groupFilesByDay`, the chat's `dayCaption`: `files-day` with `data-day`
YYYY-MM-DD, `files-day-caption`), one search for both (`files-search`, `filterFilesByName`;
`files-none`), and on a made file "Open in chat" (`file-row-chat`, `href` = lib/messageLink
`messagePath`, `data-message-id` = the reply's T3 `messageId`, as the feed rows' `data-message-id`):
the newest reply that links it (`outFileMessages`, the cards' parser; home chat only), none when
no reply does; the details pane has a Files section (the newest three, no days). Bytes only through the launcher (`lib/files.ts`), never a URL a file controls. Phone
scopes for phase C: `FILE_ROUTE_SCOPES`. QA: `node scripts/qa/files-e2e.ts --web-port N
[--t3-port … --control-port …] --out DIR` (build bot-web first; 56 checks, shots at 1440 dark and
light, 390 dark; `attachments-<w>-<theme>.png` the mixed composer; the mp4 is
`scripts/qa/fixtures/clip.mp4`, 3 KB, recorded by Chrome's MediaRecorder).

## Handoffs

**Handoffs** (docs/hld/handoffs-rooms.md "Phase 1 measurements" and "Phase 1 as built"; Fable r1): a
Bot hands a request to another of the owner's Bots by ending a reply with one `openbots-handoff`
block (bot-kit `handoffs`: `parseHandoffBlock`, strict; the persona's working rule teaches it).
The launcher's worker (`control/handoffWorker.mjs`, the launcher's T3 session) reads blocks only
from finished replies of a Bot's HOME chat after this install enabled handoffs, with the feed's
own reading of a reply (bot-kit chat/fenced.ts `replyBlocks`: fence-aware; a handoff fence inside
another fence is refused, never recorded), admits them
(depth 1: a run a handoff or an answer started can't hand off; caps; the pair-loop guard; one open
per pair; the sender's identity-bound `handoff` rule, owner-started chains only, 10 a day), and the
owner taps Send once, Always allow or Don't send on the card. Delivery is reserve (T3 `defer_start`),
restart (detach every live session while it holds the chat), verify, release, verify by run order
(adapter `delivery.ts`; script client `deliver`/`releasePreparedRun`/`cancelQueuedRun`/`interruptRun`):
T3 keeps the session id across a restart and queues a start behind an intervening run, so a
session id proves nothing. A reservation T3 queued is cancelled (busy, later), one not released in
30 s or any failed check is interrupted and refused ("OpenBots couldn't give <B> a clean start for
this"); the sweep interrupts reservations the ledger doesn't hold; recovery without a baseline
withdraws. Every answer waits for the owner's Send back (`answer-awaiting-owner`), and goes back
the same way as an `<answer-…>` envelope. Text from another Bot (task, context, answer) goes
through bot-kit `peerText` where it is stored, sent and shown: hidden, control and bidi characters
become visible marks the cards draw as chips (in words: "hidden text ×22: …", "flips text
direction"; the exact mark in the title and `data-peer-mark`), tag-like text a placeholder; an
answer renders in bot-ui `markdown/PeerMarkdown` with bot-kit `peerMarkdown`'s SAFE SUBSET
(paragraphs, bold, italic, inline code, fences with their info string as text, lists keeping
their numbers, quotes, ATX headings, links as "text (address)"; everything else shown as its
source, `data-peer-literal`; plain text, `data-peer-plain`, if any token wouldn't be drawn in
order). Every character is drawn or is a syntax marker of a supported construct. The ledger stays small: refused blocks
keep no task, at most 100 records a Bot a day, the writer keeps 2,000 records and 4 MiB. Stop all
(and a roster Stop) pauses handoffs first (`pauseHandoffs`), for every Bot, and says so in those
words: the toast and the roster's note (`handoffs-paused-note`, `handoffs-paused-text`) read bot-kit
`HANDOFFS_PAUSED_FOR_ALL` ("Handoffs are paused for all Bots until you turn them back on"; the
toast's words are roster `stopNotice`), with Turn back on on a computer ("…from your computer" on
a phone), and the Stop all confirmation says it before. A waiting handoff or answer is
pushed as needs-you (`control/handoffEvents.mjs` → the notifier → `handleHandoffEvent`), and the
roster says so: the Bot whose chat holds the tap (a handoff's sender, an answer's writer, as the
push) needs you, "Waits for you · Handoff to <B>" / "Waits for you · Answer for <A>" (the state first), word "Handoff",
and counts in the badge (bot-web's and the launcher's push badge, bot-kit handoffs
`botsWaitingOnOwner`); a sender whose handoff's answer is still to come reads "Waiting for <B>'s
answer" instead of idle (bot-kit handoffs `rosterHandoffs` → roster `RosterBotInput.handoffs`;
bot-web reads every Bot's open records in one call, `useOpenHandoffs`: `GET /v1/handoffs?open=1`, 15 s, 5 s while one is open). Nothing
is delivered into a chat whose model this host can't run (limits/models.mjs `modelBlocked`:
refused, or the answer kept, "<B>'s model isn't available on this computer"). A routine
proposal or an app request in a run that is neither the owner's nor a routine's is refused on its
card (feed rows' `refused`); without a ledger a run is the owner's only by its own message, and
`/threads/:env/:thread` sends a Bot's chat to its Bot's page. The ledger
(`<state>/control/handoffs/`, 0600, in every deny) is the ONLY source of provenance: bot-kit feed
rows `peer` render only for message ids it names (never from text, `senderThreadId` or
`creationSource`), and bot-kit `runOrigin` (owner, routine, handoff, unknown) decides that a
card of a handoff run (or of one nobody can attribute, e.g. a broken ledger) offers Allow once
and Deny only (adapter: `respondToApproval` and the launcher's grant need `attended`), no saved rule
answers it, and no edit grant does. Handoff and result runs count as the receiver's automatic
work. bot-web: `~/lib/handoffs` (`useBotHandoffs`, `tapHandoff`, `saveHandoffSettings`),
`features/chat/handoffChat.tsx` (the card, the peer bubble, the answer row, the feed option),
bot-ui `chat/HandoffCard.tsx`, the queue tray's "Waiting for <A>'s handoff to start" (or "<B>'s answer to come in"), handoff
rules in Rules and Settings › Permissions, which also has Handoffs (`#handoffs`: pause; `#handoff-limits`: the caps, folded). Fake scripts:
`handoff <target>` (a reply with a block), `handoff-answer` and `handoff-result` (run by
themselves for a delivered `<handoff-…>`/`<answer-…>`; a delivered task that is a fake command
runs that command), `injected-page <target>`. QA: `node scripts/qa/handoffs-e2e.ts [--t3-port 4893
--control-port 4894 --web-port 5293] [--out DIR]` (a private stack with a fake ntfy, build bot-web
first; 79 checks, ~9 min, shots at 1440 and 390 dark, the roster's handoff lines, the pause and
the phone chat header (also at 340) in light too: also the chips of a hidden-character answer,
the pause after Stop all, the pushes); deliveries are T3's fresh-context send (`freshDelivery.mjs`),
and the gating measurement is
`node scripts/qa/handoff-session-allow-real.ts [--provider claude|codex|both] [--dry-run]` (REAL
turns, at most 6: only when asked). Test ids: `handoff-card` (`data-state`
waiting/active/done/refused/invalid), `handoff-title`, `handoff-status`, `handoff-task`,
`handoff-context`, `handoff-files`, `handoff-answer-line`, `handoff-removed`, `handoff-answer`,
`handoff-answer-text` (a `peer-markdown`), `handoff-reason`, `handoff-note`, `handoff-trust`, `handoff-error`,
`handoff-hint` (a phone's quiet line), `handoff-paused-link` (`handoff-turn-on`, to `/settings#handoffs`),
`handoff-problem`, `handoff-pair`, `handoff-<send|always|decline|stop|send-answer|keep-answer>`
(buttons, with `data-action`), `handoff-open-other`, `handoff-row`, `handoff-answer-row`
(`handoff-answer-status`, `handoff-answer-hint`, `handoff-row-<action>`), marks as `[data-peer-mark]`
chips, an answer's links `[data-peer-link]`, `peer-message` (`data-role` handoff/answer:
`peer-label`, `peer-text`, `peer-context`, `peer-consent`, `peer-open`), `queue-handoff`,
`rule-handoff` (`rule-handoff-scope`: what it covers), `settings-handoffs` (`handoffs-paused`, `handoffs-cap-<sentPerBot|receivedPerBot|perPair>`,
`handoffs-settings-error`); a withdrawn attempt is an `event-chip` (`kind` `handoff-withdrawn`).

## Side chats

**Side chats** (docs/hld/side-chats.md): more chats with a Bot besides its pinned home chat, at
`/bots/:slug/chats/:threadId` (`BotSideChatPage`: only a thread of the Bot's project, archived
ones included; the home chat's id opens the home chat; a server-made id is spelled cleanly in the
URL, `thread:` dropped and `:` as `~`, by bot-kit `chatPathSegment`, read back by
`chatIdOfSegment`, which also reads an old link's raw id). The Chats section of the Bot panel's
Library (`features/details/ChatsSection.tsx`, a sheet on phones) lists the Home chat, the owner's chats
newest first, one row per fresh-chat routine (bot-kit `groupChats`: "7 runs · last 7:30 AM";
tapping it unfolds the runs, named by when they ran, with Done, Failed or Running) and, folded, Archived; "+" starts one (a "New chat…" row at once), each side
chat has Rename, Archive/Unarchive (a toast with Undo) and Delete (asked first) in its ⋯ menu,
which a long press on the row opens on touch (the shared hold; the lift opens no chat). A new chat is
"New chat" until its first message goes, then takes a title from that message's first line
(bot-kit `firstMessageTitle`/`chatTitleFromMessage`: plain text, about 40 characters cut on a word
with "…", no model call; `titleChatFromFirstMessage` after the chat's send); one the owner renamed
never does (Rename is remembered in this browser, `openbots.renamedChats.v1`). `~/lib/bots`
`useBotChats` (bot-kit `botChats`; T3 lists archived threads apart: `t3.shell.archivedAtom`; which
routine started a thread: its first run's message, `t3.bots.threadRoutine`, title and time until
read) and `startBotChat`/`renameBotChat`/`archiveBotChat`/`deleteBotChat` (`chatsCore.ts`): a new
chat's id goes into BotState `chatThreadIds` first, then `t3.bots.createChat` (Supervised, the
Bot's model, unpinned); a model move takes every thread of the project along (shell and archived:
`t3.bots.archivedThreadIds`). A routine may run in a fresh chat each time (the dialog's "Run in a
fresh chat each time": T3's thread-less task, a new thread per run named after it); the home chat
shows a `chat-link` row where each ran (bot-kit `routineChatLinks`, feed `chatLinks`; back-to-back
runs of one routine are one row with `count`), and a push opens the chat its headline is about
(`/bots/<slug>/chats/<thread>`, an allowed push path). On a phone (a device token) chats are
started, renamed and archived through its server session, unrecorded (`chatThreadIds` is the
computer's: stateScope.mjs, like the home thread and earlier ones), and Delete says "Delete from a
computer". A Bot's delete sweeps a stored home thread's log only when the capture lists it, and a
server-made id's (`thread:project:<uuid>:<uuid>`) only for the stored project; an id spelled like
such a log name (T3 cuts names at 80) never.
The chat header (shell design §3, `features/chat/ChatHeader.tsx`): the Bot on the left as the title menu
(`chat-title`, "{Name} chats": Home chat, the five newest side chats, Handoffs ›, New chat, All chats… (the
panel's Library tab), Memory, Files and Computer; `title-menu`, `title-menu-chat`, `title-menu-new`, `title-menu-all`), a side chat as
`Bot › chat` (`side-chat-home`, `side-chat-title`), the panel toggle on the right. On a phone the pill gives
the Bot's name priority (`features/chat/headerFit.ts` `phoneHeaderFit`, measured by `usePhoneHeaderFit`):
a side chat's title on the line under it; the back button and the toggle always stay; its menu is a
bottom Drawer list. "Asks first · <apps>" (bot-kit chat `chatSafetyLine`) sits at the panel's foot and
heads Bot settings › Rules; only a raw chat (no panel) states its mode in the header (`chat-access`). It
never overclaims: a Bot's line counts what answers without asking ("Asks first · 2 rules · No apps").
One vocabulary: "Asks first" as a label, "asks before it acts" in sentences, never "Supervised".
Presence names the chat (`view.threadId`); the notifier, reminders, the badge and the limits
worker's cap look at every thread of the Bot's project. QA: `node scripts/qa/side-chats-e2e.ts
--web-port N [--t3-port 4835 --control-port 4836] --out DIR` (a private server, the fake agent;
50 checks, dark shots at 1440 and 390; the titled chat, the long press (touch and pen) and the phone headers in
light too). Test ids: `details-chats`, `chat-row` (`data-thread`,
`data-home`, `data-archived`), `chat-group` (`data-routine`, `data-runs`), `chat-group-row`,
`chat-group-toggle` (the chevron only: the row unfolds), `chat-pending`, `chats-note` (`chats-note-which`, `chats-note-kept`), `routine-own-chat`, `chat-delete-copy`, `side-chat-hint`,
`chat-open`, `chat-menu`, `chat-new`, `chat-rename`,
`chat-rename-input`, `chat-archive`, `chat-unarchive`, `chat-delete`, `chat-delete-confirm`,
`chats-archived-toggle`, `side-chat-title` (on a phone `data-shown` while it shows), `side-chat-home`, `side-chat-archived`, `chat-back`,
`chat-header`, `chat-title`, `chat-header-name`, `chat-header-room`, `chat-link` (`data-status`, `data-count`), `routine-fresh-chat`.

- Responsive modes come from `useShell().mode` (`desktop` ≥980, `tablet` 768-979, `phone`
  <768). On phones `/` shows the roster with the home bar, every other route is full screen,
  and body text is 16px. Tap targets ≥44px on phones.
- Add `data-testid`s to things QA must find.
