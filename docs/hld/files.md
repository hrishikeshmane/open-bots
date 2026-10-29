# Files in and out (research 18 item 3)

Status: built on `feat/files`, 2026-10-16. One page; the code says the rest.

## What the user gets
- **In:** attach any file up to 25 MB in the chat, up to 20 a message (images and files together;
  T3's per-turn cap, `PROVIDER_SEND_TURN_MAX_ATTACHMENTS`, is 100). It lands in the Bot folder's
  `inbox/`, the message names it (`[file] inbox/report.pdf · PDF · 240 KB`, one line per file), and
  the bubble shows a file card. Images still go to the model as images when its provider takes
  them and they are one of T3's image types (GIF, JPEG, PNG, WebP; by name when the browser gives no
  type), within 10 MB each and 80 MB a message (T3's limits); an SVG, HEIC or BMP is a file. Empty
  files are refused, as T3 refuses them. Over 20: a quiet toast, the first 20 kept.
- **PDF (research 29 WP10, T3 #21358):** T3 now sends a PDF *attachment* to Claude as a document,
  but only through its staged-upload route, and over Claude's budget it keeps the file path-only, a
  path in T3's state that a Bot's sandbox can't read. A Bot's PDF stays an `inbox/` file instead:
  the Bot reads it from its own folder (Claude's Read takes PDFs page by page), it works on every
  provider, and it stays in the Library. Outside a Bot's chat the picker offers T3's image types only.
- **Video (research 25 §5 #10):** mp4, mov and webm go to `inbox/` only, like any file: T3's upload
  takes images alone (`UploadChatAttachment` is the image schema; its `file` attachments are
  path-only), so there is no other path. The cap stays 25 MB: the route reads the whole body into
  memory under the control server's 30 s `requestTimeout`, so a bigger video needs a streamed route
  first. The composer shows a poster frame from the local file (`<video preload="metadata">`, never
  played); the launcher sniffs the bytes (ftyp brand, EBML DocType) and the viewer plays it from a
  same-origin Blob of that type, with controls and no autoplay.
- **Out:** a Bot writes files into `out/` and links them (`[Q3 report](out/q3-report.pdf)`); the
  reply shows a file card with Preview and Download.
- **Files** (the page `/bots/:slug/files`, and a Files section in the details pane): inbox and
  out, newest first, with a preview: images, PDF, text, Markdown, CSV as a table. Everything else
  downloads.
- **Open in chat** (wave 3 E, side chats since wave 4 C): a made file links to the NEWEST reply
  that links it, in the home chat or any side chat of the Bot (the owner's, handoffs', routine
  runs', earlier home chats, archived ones), on the Files page and in the Bot panel's Files section
  alike (`useFileMessages`, bot-kit `newestFileMessages`: by the reply's time, a tie keeps the home
  chat). It opens that chat at the reply, ringed (`#message=<id>`; a chat takes the hash only on its
  own address, `isChatPath`, so a panel link from the home chat isn't taken by it). Cheap on
  purpose: the home chat is its live outline; a side chat is one read of the server's bounded
  newest window (`t3.bots.threadReplies`), the newest 12 that ran, one at a time, cached for the
  page by the chat's run stamp, never while a reply streams. A file linked only from an older page,
  or from a chat past the cap, shows no link (never a wrong one). Describe drafts never link: they
  run in a throwaway project, not the Bot's.

## The launcher's routes (`apps/openbots/src/control/files.mjs`)
| Route | Does | Phone scope (phase C) |
| --- | --- | --- |
| `PUT /v1/bots/:bot/files/inbox/:name` (octet-stream) | one upload, 25 MB | `upload` |
| `GET /v1/bots/:bot/files/out` · `/out/*path` | list (`?path=` looks files up) · download | `files` |
| `GET /v1/bots/:bot/files/inbox` · `/inbox/*path` | list · download | `admin` (not for phones) |
| `DELETE /v1/bots/:bot/files/inbox/:name` | remove an upload | `admin` |

`files.mjs` exports `FILE_ROUTE_SCOPES`; phase C spreads it into `ROUTE_SCOPES` and adds
`files` and `upload` to `ALL_SCOPES` (both device-allowed), so of a Bot folder a phone may read
`out/` and add to `inbox/`, nothing else. The scope is per route, not per Bot: a paired phone can
do that for every Bot. Phase C: the server's 30 s `requestTimeout` covers a whole upload, so a
25 MB one over a slow phone link can be cut off; the upload route needs a longer timeout or a
streamed body.

- **Names:** the server makes the name (`uploadName`): NFKC, no control, bidi or invisible
  characters, anything but letters (two marks each at most), digits, space and `._-()+,` replaced,
  no `..`, no leading dots, at most 120 characters and 200 bytes with the extension kept, never a
  protected name (bot.json, the persona and instruction files CLAUDE.md, AGENTS.md… in any case,
  `*.mcp.json`, settings files: it becomes `upload-CLAUDE.md`). A taken name gets " (2)"; the
  message and the browser show the name the server chose.
- **Writes:** only `<Bot folder>/inbox/<name>`: the Bot folder and `inbox/` are opened
  `O_DIRECTORY|O_NOFOLLOW` and, on Linux, everything below goes through the open folder
  (`/proc/self/fd/N/<name>`, like openat), so swapping `inbox/` for a link mid-upload can't move
  the write (elsewhere a realpath check after). A temp file opened `O_EXCL|O_NOFOLLOW` is
  hard-linked to its name (`link` fails on anything already there, a planted link included, so
  nothing is ever followed or overwritten; an exclusive copy where hard links aren't supported) and
  unlinked. Quota per Bot: 200 MB and 300 files in `inbox/`, counting the files the Files page
  shows (dot-files don't count); the count stops once the inbox is full, and an `inbox/` with
  more than 5,000 entries counts as full.
- **Reads:** every folder opened as above, the file opened `O_NOFOLLOW|O_NONBLOCK`, `fstat` a
  regular file with one link, its inode checked against the name again; at most 100 MB per
  download. A listing walks `out/` at most 3 folders deep under one work budget (5,000 entries
  and 500 folders, streamed with `opendir`, so a Bot's 100k empty folders cost about 30 ms), sorts
  what it found by time and keeps the newest 500 (`truncated` when there was more); dot-files,
  links, hidden-character and wide-space names are skipped. A reply's cards look their files up
  by path (`?path=`, 50 at most), so a linked file past the 500 still has its card.
- **Responses:** `application/octet-stream`, `Content-Disposition: attachment` (RFC 5987 name),
  `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'`,
  `no-store`. The type is sniffed from the bytes (`X-OpenBots-Mime`, and in lists): PDF, PNG,
  JPEG, GIF, WebP, mp4/mov/webm video, text (UTF-8 without NULs: plain, Markdown, CSV by
  extension), else binary.
  SVG and HTML are text.

## Previews (bot-web), never HTML on our origin
The bytes are fetched with the bearer and become a Blob of the sniffed type only, in one dialog
(features/files/viewer.tsx). Images: an `<img>` of a raster type (never SVG). PDF: a new tab
opened during the click, pointed at a `application/pdf` Blob (the browser's viewer). Text: a
`<pre>`; CSV: a table of text cells (200 rows); Markdown: BotMarkdown (no raw HTML, remote images
gated, relative links inert). HTML and SVG are text. Downloads are `application/octet-stream`
Blobs with `a.download`. Text and CSV cells spell out hidden characters (bot-kit `revealText`).
The chat's Markdown no longer turns a relative link into a navigation.

## Bots
Both kinds read `inbox/` and write `out/` inside their folder; nothing about the sandbox changes
(the route writes only `inbox/`, which Bots could write anyway). **Codex:** its shell is
read-only, so it reads `inbox/` with commands and writes `out/` with apply_patch (the approval
check allows a file change inside the folder and makes its folders): text files only (no binary
patches); each patch is a card. The working rules (bot-kit `OPEN_BOTS_RULES`, `CODEX_RULES`) say
where files are and how to link them. Images the model takes still go as images (not to inbox/);
in a chat whose model takes none, or over 10 MB, they go to inbox/ like any file.

**Phone:** the phone may add to `inbox/` and read `out/`. Its own uploads' cards (an `inbox/`
read) answer "This device can't open the file" until reads of inbox/ are allowed to devices.

## Tests
Names, MIME sniffing, trailer and link parsing (bot-kit); the routes' refusals: links planted at
every level, a swap mid-upload, hard links, protected names, quota, size, type headers, the work
budget (100k folders listed in under 100 ms), the newest-first cap and lookups (launcher); an e2e
with the fake agent (`scripts/qa/files-e2e.ts`): upload, the cards, previews, downloads, the
Files page, screenshots.
