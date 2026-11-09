import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";

import { createNotices, parseNotice } from "../src/notices.mjs";

/** Electron's Notification as the OS sees it: what was shown, closed and removed. */
function fakeElectron() {
  const os = { shown: [], closed: [], removedGroups: [], bounces: 0, instances: [] };
  class Notification extends EventEmitter {
    static isSupported = () => true;
    static removeGroup = (group) => os.removedGroups.push(group);
    constructor(options) {
      super();
      this.options = options;
      os.instances.push(this);
    }
    show() {
      os.shown.push(this.options);
    }
    close() {
      os.closed.push(this.options.id);
    }
  }
  return { os, electron: { Notification, app: { dock: { bounce: () => (os.bounces += 1) } } } };
}

const bot = (slug, status, unread) => ({ slug, name: slug, status, unread, primary: false });

test("a finished Bot is silent; one that needs you sounds and bounces the Dock", () => {
  const { os, electron } = fakeElectron();
  const notices = createNotices(electron, { onClick() {}, onReply() {} });
  notices.show({ slug: "ana", kind: "done", title: "Ana is done", body: "" });
  notices.show({ slug: "ben", kind: "needs-you", title: "Ben needs you", body: "" });
  assert.deepEqual(os.shown.map((n) => [n.title, n.silent]), [["Ana is done", true], ["Ben needs you", false]]);
  assert.equal(os.bounces, 1);
});

test("notices clear once the chat is watched", () => {
  const { os, electron } = fakeElectron();
  const notices = createNotices(electron, { onClick() {}, onReply() {} });
  notices.show({ slug: "ana", kind: "done", title: "Ana is done", body: "" });
  notices.sync([bot("ana", "idle", false)], null);
  assert.deepEqual(os.removedGroups, [], "a chat marked read behind a hidden window keeps its notice");
  notices.sync([bot("ana", "idle", false)], "ana");
  assert.deepEqual(os.removedGroups, ["openbots-bot:ana"]);
  assert.equal(os.closed.length, 1);
});

test("notices clear once the chat is read somewhere else", () => {
  const { os, electron } = fakeElectron();
  const notices = createNotices(electron, { onClick() {}, onReply() {} });
  notices.show({ slug: "ana", kind: "needs-you", title: "Ana needs you", body: "" });
  notices.sync([bot("ana", "needs-you", true)], null);
  assert.deepEqual(os.removedGroups, []);
  notices.sync([bot("ana", "idle", false)], null);
  assert.deepEqual(os.removedGroups, ["openbots-bot:ana"]);
});

test("a click opens the Bot; a reply goes to it", () => {
  const { os, electron } = fakeElectron();
  const events = [];
  createNotices(electron, { onClick: (slug) => events.push(["open", slug]), onReply: (slug, text) => events.push(["reply", slug, text]) }).show({ slug: "ana", kind: "done", title: "Ana is done", body: "" });
  os.instances[0].emit("click");
  os.instances[0].emit("reply", {}, "thanks");
  assert.deepEqual(events, [["open", "ana"], ["reply", "ana", "thanks"]]);
});

test("only well-formed notices from the page are shown", () => {
  assert.deepEqual(parseNotice({ slug: "ana", kind: "done", title: "Ana is done", body: "x" }), { slug: "ana", kind: "done", title: "Ana is done", body: "x" });
  assert.equal(parseNotice({ slug: "ana", kind: "spam", title: "x" }), null);
  assert.equal(parseNotice({ slug: "", kind: "done", title: "x" }), null);
  assert.equal(parseNotice(null), null);
});
