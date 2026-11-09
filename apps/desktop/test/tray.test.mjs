import assert from "node:assert/strict";
import { test } from "node:test";

import { botLabel, needsYouCount, trayTemplate } from "../src/tray.mjs";

const bot = (slug, status, unread = false) => ({ slug, name: slug[0].toUpperCase() + slug.slice(1), status, unread, primary: false });

test("each Bot's row says its state; unread gets a dot", () => {
  assert.equal(botLabel(bot("ana", "needs-you", true)), "● Ana · Needs you");
  assert.equal(botLabel(bot("ben", "working")), "Ben · Working");
  assert.equal(botLabel(bot("cleo", "unread", true)), "● Cleo");
  assert.equal(botLabel(bot("dev", "error")), "Dev · Failed");
  assert.equal(botLabel(bot("eve", "idle")), "Eve");
});

test("the count is the Bots that need you", () => {
  assert.equal(needsYouCount([bot("ana", "needs-you", true), bot("ben", "working"), bot("cleo", "needs-you")]), 2);
});

test("a Bot's row opens its chat; the app's own items follow", () => {
  const opened = [];
  const actions = { open: (target) => opened.push(target), quickAsk: () => opened.push("quick"), quit: () => opened.push("quit") };
  const items = trayTemplate([bot("ana", "idle")], actions);
  assert.deepEqual(
    items.map((item) => item.label ?? item.type),
    ["Bots", "Ana", "separator", "Open OpenBots", "Quick Ask…", "separator", "Quit OpenBots"],
  );
  items.find((item) => item.label === "Ana").click();
  items.find((item) => item.label === "Quit OpenBots").click();
  assert.deepEqual(opened, ["/bots/ana", "quit"]);
});

test("before the web app reports, only the app's items show", () => {
  const items = trayTemplate([], { open() {}, quickAsk() {}, quit() {} });
  assert.deepEqual(items.map((item) => item.label ?? item.type), ["Open OpenBots", "Quick Ask…", "separator", "Quit OpenBots"]);
});
