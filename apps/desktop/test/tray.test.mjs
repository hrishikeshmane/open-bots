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
    ["Bots", "Ana", "separator", "Open OpenBots", "Quick Ask…", "separator", "Quit, Keep Bots Running"],
  );
  items.find((item) => item.label === "Ana").click();
  items.find((item) => item.label === "Quit, Keep Bots Running").click();
  assert.deepEqual(opened, ["/bots/ana", "quit"]);
});

test("before the web app reports, only the app's items show", () => {
  const items = trayTemplate([], { open() {}, quickAsk() {}, quit() {} });
  assert.deepEqual(items.map((item) => item.label ?? item.type), ["Open OpenBots", "Quick Ask…", "separator", "Quit, Keep Bots Running"]);
});

test("a packaged app's menu: Start at Login, and a quit that says the Bots keep running beside one that stops them", () => {
  const done = [];
  const actions = { open() {}, quickAsk() {}, quit: () => done.push("quit"), quitAndStop: () => done.push("stop"), toggleStartAtLogin: () => done.push("login") };
  const items = trayTemplate([], actions, { startAtLogin: true });
  assert.deepEqual(
    items.map((item) => item.label ?? item.type),
    ["Open OpenBots", "Quick Ask…", "separator", "Start at Login", "separator", "Quit, Keep Bots Running", "Quit and Stop Bots"],
  );
  const login = items.find((item) => item.label === "Start at Login");
  assert.deepEqual([login.type, login.checked], ["checkbox", true]);
  for (const label of ["Start at Login", "Quit, Keep Bots Running", "Quit and Stop Bots"]) items.find((item) => item.label === label).click();
  assert.deepEqual(done, ["login", "quit", "stop"]);
  assert.equal(trayTemplate([], { ...actions, quitAndStop: null }, { startAtLogin: false }).some((item) => item.label === "Quit and Stop Bots"), false, "a dev build never stops the shared dev stack");
});

test("a Bot whose hand-made folder has a page's name opens its chat at /bots/~<name>, not that page", () => {
  const opened = [];
  const items = trayTemplate([bot("new", "idle"), bot("Settings", "idle")], { open: (target) => opened.push(target), quickAsk() {}, quit() {} });
  for (const item of items.filter((entry) => typeof entry.click === "function").slice(0, 2)) item.click();
  assert.deepEqual(opened, ["/bots/~new", "/bots/~Settings"]);
});
