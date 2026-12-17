import assert from "node:assert/strict";
import { test } from "node:test";

import { deepLinkInArgv, deepLinkPath, registersUrlScheme } from "../src/deepLink.mjs";

test("each kind of link opens its page", () => {
  assert.equal(deepLinkPath("openbots://", "openbots"), "/");
  assert.equal(deepLinkPath("openbots://home", "openbots"), "/");
  assert.equal(deepLinkPath("openbots://bot/ana", "openbots"), "/bots/ana");
  assert.equal(deepLinkPath("openbots://chat/ana/thread-1", "openbots"), "/bots/ana/chats/thread-1");
  assert.equal(deepLinkPath("openbots://settings", "openbots"), "/settings");
  assert.equal(deepLinkPath("openbots://settings/notifications", "openbots"), "/settings#notifications");
  assert.equal(deepLinkPath("openbots://settings/computer/devices", "openbots"), "/settings?row=devices#computer");
  assert.equal(deepLinkPath("openbots:bot/ana", "openbots"), "/bots/ana");
});

test("a slug is one path segment, never a way out of it", () => {
  assert.equal(deepLinkPath("openbots://bot/a%2Fb", "openbots"), "/bots/a%2Fb");
  assert.equal(deepLinkPath("openbots://bot/..%2F..%2Fsettings", "openbots"), "/bots/..%2F..%2Fsettings");
});

test("a Bot folder named like a page (made by hand) opens its chat at /bots/~<name>, never the page", () => {
  assert.equal(deepLinkPath("openbots://bot/new", "openbots"), "/bots/~new");
  assert.equal(deepLinkPath("openbots://bot/Settings", "openbots"), "/bots/~Settings");
  assert.equal(deepLinkPath("openbots://bot/~new", "openbots"), "/bots/~new", "the address's own spelling works too");
  assert.equal(deepLinkPath("openbots://bot/%7Enew", "openbots"), "/bots/~new");
  assert.equal(deepLinkPath("openbots://chat/settings/thread-1", "openbots"), "/bots/~settings/chats/thread-1");
  assert.equal(deepLinkPath("openbots://bot/news", "openbots"), "/bots/news", "only whole page names");
  assert.equal(deepLinkPath("openbots://bot/~ana", "openbots"), "/bots/ana");
  assert.equal(deepLinkPath("openbots://bot/~", "openbots"), null);
  assert.equal(deepLinkPath("openbots://chat/~/thread-1", "openbots"), null);
});

test("anything else opens nothing", () => {
  assert.equal(deepLinkPath("openbots://bot", "openbots"), null);
  assert.equal(deepLinkPath("openbots://bot/a/b", "openbots"), null);
  assert.equal(deepLinkPath("openbots://settings/a/b/c", "openbots"), null);
  assert.equal(deepLinkPath("openbots://evil/x", "openbots"), null);
  assert.equal(deepLinkPath("openbots://bot/%E0%A4%A", "openbots"), null);
  assert.equal(deepLinkPath("https://example.com/bot/ana", "openbots"), null);
  assert.equal(deepLinkPath("not a url", "openbots"), null);
});

test("a dev build answers only its own scheme", () => {
  assert.equal(deepLinkPath("openbots://bot/ana", "openbots-dev"), null);
  assert.equal(deepLinkPath("openbots-dev://bot/ana", "openbots-dev"), "/bots/ana");
});

test("a second instance's argv carries the link", () => {
  assert.equal(deepLinkInArgv(["/app/OpenBots", "--flag", "openbots://bot/ana"], "openbots"), "openbots://bot/ana");
  assert.equal(deepLinkInArgv(["/app/OpenBots"], "openbots"), null);
});

test("a packaged app makes itself the openbots:// handler unless a launch check says not to; a dev build never here", () => {
  assert.equal(registersUrlScheme({ packaged: true, env: {} }), true);
  assert.equal(registersUrlScheme({ packaged: true, env: { OPEN_BOTS_DESKTOP_NO_URL_SCHEME: "1" } }), false);
  assert.equal(registersUrlScheme({ packaged: true, env: { OPEN_BOTS_DESKTOP_NO_URL_SCHEME: "0" } }), true);
  assert.equal(registersUrlScheme({ packaged: false, env: {} }), false);
});
