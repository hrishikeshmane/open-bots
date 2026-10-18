# Fable design review: Can-access line + draft destinations (2026-10-14)

**Verdict: FIX** — the panel design is right; two logic holes undercut the exact incident it exists for, plus copy drift.

Must-fix:

1. **Same-name channel counts as "sent before".** `packages/bot-kit/src/chat/destination.ts:598-606`: `channelKeys` emits both an id key and a name key and `isKnown` is `some(...)`. A Bot that once posted to private `#q4-numbers` (id A) will show a post to public `#q4-numbers` (id B) with no `new` flag; if the input lacks `is_private` and the name has no PRIVATE_WORDS hit, `flags` is empty → Send enabled, zero friction. That is the Grok collision verbatim. `destination.test.ts:122` codifies it ("either spelling counts"). Rule: when `channel.id !== null`, known ⇔ id key known; name key is the fallback only when there is no id. Keep writing both keys.

2. **`reviewed` survives the input it was given for.** `packages/bot-ui/src/chat/Cards.tsx:117-122`: `confirmedFor` is keyed on `whereKey`, `reviewed` is a plain boolean. Status `truncated` → user opens "View full request", sees "(preview, loading the rest…)", `reviewed=true`; full input arrives, still `unknown`, Send is on though nobody read the real request. Key it on `whereKey` like `confirmedFor`, or don't set it while `request.inputTruncated`.

3. **Unknown visibility is silent.** `destination.ts:612-618` builds `details` from `channel.visibility`; null renders nothing (team-ops-known shot: bare "Channel #team-ops"). The user can't tell "public" from "we don't know". Append "visibility not shown" to the secondary (a row detail, not a flag — don't make every Slack post a warning).

4. **Copy drift / two vocabularies.** `bee09ed` (after the screenshots) changed the line to "reads freely; asks before changing or sending" (`access.ts:7,84`). Re-shoot. On the same details pane the Apps section says "Read · Write · Send and share" 400px below "asks before changing or sending" (cfo-public-channel-desktop). One grant, two dialects; align the Apps chips to the Can-access verbs.

On the judging questions:
- Unmissable without alarm fatigue: yes. team-ops-known is a two-row panel, dark Send; cfo-public is four flags plus confirm. Hierarchy reads correctly.
- Confirm friction: one tap, flags above say why, label names the exact target. Good. Blocked reason lives only in `title` (`Cards.tsx:191`), invisible on phones — acceptable because the amber row is adjacent.
- Phone: fine; chips wrap, 44px targets, channel ID truncates to "C07…" (fine, it's the noise item).
- Contrast: amber-on-dark flags and External chips legible in both themes.
- Consistency: header/body/footer match the approval card.

Also noted:
- `Feed.tsx:59` marks known on approval delivery, not tool success; a 404'd channel becomes "known".
- Raw channel ID in the Channel secondary adds noise for a human; consider moving it to "View full request".
