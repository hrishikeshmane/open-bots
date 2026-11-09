/**
 * Native notifications from the web app (`desktop:notify`): a Bot that finished is silent, a Bot
 * that needs you plays a sound and bounces the Dock once. Each Bot's notices share a group, so
 * they clear together once the chat is read: open in a focused window, or read elsewhere (it was
 * unread or waiting on you after the notice, and no longer is). A chat open behind a hidden window
 * is marked read by the web app at once, so "not unread" alone never clears a notice.
 */
export const KINDS = {
  done: { silent: true, bounce: false },
  failed: { silent: true, bounce: false },
  "needs-you": { silent: false, bounce: true },
};

export const groupOf = (slug) => `openbots-bot:${slug}`;

const waiting = (bot) => bot.unread || bot.status === "needs-you";

/**
 * The Bots whose notices clear now. `shown` maps each Bot with notices on screen to whether it has
 * been seen waiting (unread or needing you) since; that map is updated in place.
 */
export function readSlugs(shown, bots, watchedSlug) {
  const bySlug = new Map(bots.map((bot) => [bot.slug, bot]));
  return [...shown.keys()].filter((slug) => {
    if (slug === watchedSlug) return true;
    const bot = bySlug.get(slug);
    // A Bot that is gone (deleted, another server) has nothing left to read.
    if (bot === undefined) return true;
    if (waiting(bot)) {
      shown.set(slug, true);
      return false;
    }
    return shown.get(slug) === true;
  });
}

/** A notice as the web app sends it, checked: anything else is dropped. */
export function parseNotice(value) {
  if (value === null || typeof value !== "object") return null;
  const { slug, kind, title, body } = value;
  if (typeof slug !== "string" || slug === "" || !Object.hasOwn(KINDS, kind) || typeof title !== "string") return null;
  return { slug, kind, title: title.slice(0, 120), body: typeof body === "string" ? body.slice(0, 240) : "" };
}

/**
 * Shows and clears notices. `electron` is `{ Notification, app }`; `onClick(slug)` opens the chat,
 * `onReply(slug, text)` sends a reply typed into the notice.
 */
export function createNotices({ Notification, app }, { onClick, onReply, log = () => {} }) {
  // Each Bot's live notices, held so their click and reply handlers outlive garbage collection.
  const live = new Map();
  // Per Bot with notices: seen waiting since (readSlugs).
  const shown = new Map();
  return {
    show(notice) {
      if (!Notification.isSupported()) return;
      const kind = KINDS[notice.kind];
      const item = new Notification({
        id: `${groupOf(notice.slug)}:${notice.kind}`,
        groupId: groupOf(notice.slug),
        title: notice.title,
        body: notice.body,
        silent: kind.silent,
        urgency: kind.bounce ? "critical" : "normal",
        hasReply: true,
        replyPlaceholder: "Reply",
      });
      item.on("click", () => onClick(notice.slug));
      item.on("reply", (_event, text) => onReply(notice.slug, text));
      item.show();
      live.set(notice.slug, [...(live.get(notice.slug) ?? []), item]);
      shown.set(notice.slug, shown.get(notice.slug) ?? false);
      if (kind.bounce) app.dock?.bounce("informational");
    },
    /** Clears the notices of every Bot that is read now (`report`: the web app's latest). */
    sync(bots, watchedSlug) {
      for (const slug of readSlugs(shown, bots, watchedSlug)) {
        log(`notices cleared: ${slug}`);
        for (const item of live.get(slug) ?? []) item.close();
        live.delete(slug);
        shown.delete(slug);
        Notification.removeGroup?.(groupOf(slug));
      }
    },
  };
}
