# Bot sharing (v0.5 I4): design note

*Built on the F2 pipeline: validate → lint → install plan + planDigest → consent → paused, no grants
(research 15 §2.4–2.7, v05-plan.md I4). Code: bot-kit `bots/bundle.ts`, `signature.ts`,
`mausbot.ts`; bot-web `features/bots/ImportPage.tsx`; QA `scripts/qa/sharing-e2e.ts`.*

## Knowledge files
Publisher reference notes under `knowledge/`, carried in the share file's `files{}` and pinned by
`spec.files` digests. They are installed into the Bot folder as reviewed, with hidden characters
removed. Their digests go into BotState `install.baseFiles` and the planDigest. They are never
memory: they aren't loaded at session start, and AGENTS.md only lists them. They are written once,
on create, into the folder the launcher just made (T3's `projects.writeFile` is not fd-safe; see
the comment in `t3-adapter/src/bots.ts`).

## Seed notes (Mausbot v2 `seed.memory`) become knowledge, not memory
**Decision:** a package's seed notes (`MEMORY.md`, `memory/<topic>.md`) install as
`knowledge/notes/<name>`, never into the Bot's `MEMORY.md` or `memory/`.
**Why:**
- They are the publisher's text: the owner reviews them in the preview like the persona, and
  they stay publisher-attributed, digest-pinned and re-exportable.
- Merging them into memory would make a stranger's words read as what the Bot learned about its
  owner. It would also mix them with private memory that never leaves the install (research 15
  §2.7: "never merged into MEMORY.md").

A note the importer can't carry is named in that member's notices with the reason, never dropped
silently: a path outside `memory/`, a name that is a hidden or instruction file once cleaned, two
names that clean to the same file, or a value that isn't text.

## Signatures prove a key, and GitHub proves only a listing
SSHSIG over the JCS-canonical spec (namespace `open-bots.dev/botspec@1`). A verified signature with
a `github:<handle>` claim is checked against GitHub's public list of that handle's signing keys
(`?per_page=100`). The preview then says **"Key listed on @handle's GitHub"**: that wording claims
no more than the check shows. A renamed or deleted handle can be re-registered, and a listing is
not proof of who holds the key today.

The lookup tells GitHub the machine's IP address and the handle. It is sent without cookies or a
referrer, only for a verified signature, and the answer is kept for 5 minutes (docs/guide/chat.md).

## Team imports (OpenMausBot / BotMRR)
- Each member becomes an ordinary `.openbots.json` and goes through `parseImport`, then gets its
  own plan and consent.
- Caps: 20 members and 8 MiB of generated share files per team. They are checked from the team's
  text before any member is built, because each member copies its playbooks.
- The conversion runs member by member outside render, with progress on screen.
- The member list shows each Bot's routines (paused) and apps (requests) before consent.
- **Install N Bots** stays disabled until every member was opened in the preview.
