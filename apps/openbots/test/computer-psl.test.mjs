import { strict as assert } from "node:assert";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { describe, it } from "node:test";

import { parseSuffixList, PSL_FILE, PSL_RULES, registrableDomain, siteOf } from "../src/computer/psl.mjs";

describe("the vendored Public Suffix List", () => {
  const text = fs.readFileSync(PSL_FILE, "utf8");
  it("names its source, date and the upstream sha256", () => {
    assert.match(text, /^\/\/ Source: https:\/\/publicsuffix\.org\/list\/public_suffix_list\.dat$/m);
    assert.match(text, /^\/\/ Fetched: \d{4}-\d{2}-\d{2} /m);
    assert.match(text, /^\/\/ Upstream sha256: [0-9a-f]{64} /m);
    assert.match(text, /Mozilla Public\n\/\/ License, v\. 2\.0/);
  });
  it("loads thousands of rules, all ASCII", () => {
    assert.ok(PSL_RULES > 7000, `${PSL_RULES} rules`);
    for (const line of text.split("\n")) if (!line.startsWith("//")) assert.match(line, /^[!*a-z0-9.-]*$/, line);
  });
  it("keeps the hosting platforms and drops other private entries", () => {
    const { rules } = parseSuffixList(text);
    for (const kept of ["github.io", "pages.dev", "netlify.app", "vercel.app", "herokuapp.com", "appspot.com", "web.app", "firebaseapp.com", "azurewebsites.net", "cloudfront.net", "blogspot.com", "s3.amazonaws.com", "myshopify.com"]) assert.ok(rules.has(kept), kept);
    assert.ok(!rules.has("dyndns.org"), "a dynamic-DNS entry is not a hosting platform here");
  });
  it("its hash is not the upstream's (it is trimmed)", () => {
    const upstream = /Upstream sha256: ([0-9a-f]{64})/.exec(text)[1];
    assert.notEqual(crypto.createHash("sha256").update(text).digest("hex"), upstream);
  });
});

describe("registrableDomain", () => {
  const cases = {
    "example.com": "example.com",
    "www.example.com": "example.com",
    "a.b.c.example.com": "example.com",
    "WWW.Example.COM.": "example.com",
    "a.b.example.co.uk": "example.co.uk",
    "example.co.uk": "example.co.uk",
    "news.bbc.co.uk": "bbc.co.uk",
    "co.uk": "co.uk",
    "foo.github.io": "foo.github.io",
    "bar.foo.github.io": "foo.github.io",
    "github.io": "github.io",
    "a.b.com.au": "b.com.au",
    "x.y.co.jp": "y.co.jp",
    // wildcard and exception rules: *.kawasaki.jp, !city.kawasaki.jp; *.ck, !www.ck
    "www.city.kawasaki.jp": "city.kawasaki.jp",
    "a.b.kawasaki.jp": "a.b.kawasaki.jp",
    "x.a.b.kawasaki.jp": "a.b.kawasaki.jp",
    "shop.foo.ck": "shop.foo.ck",
    "www.ck": "www.ck",
    "a.www.ck": "www.ck",
    "app.vercel.app": "app.vercel.app",
    "x.app.vercel.app": "app.vercel.app",
    "my-site.pages.dev": "my-site.pages.dev",
    "store.myshopify.com": "store.myshopify.com",
    "bucket.s3.amazonaws.com": "bucket.s3.amazonaws.com",
    "me.blogspot.com": "me.blogspot.com",
    "a.b.example.com.br": "example.com.br",
    "a.example.unknowntld": "example.unknowntld",
    "a.b.c.d.e": "d.e",
    // a private entry that is not a hosting platform here reads as its parent
    "me.dyndns.org": "dyndns.org",
    // internationalized: punycode in, punycode out; a Unicode rule matches its punycode form
    "www.xn--bcher-kva.example": "xn--bcher-kva.example",
    "a.b.xn--fiqs8s": "b.xn--fiqs8s",
    "a.b.中国": "b.xn--fiqs8s",
    "93.184.216.34": "93.184.216.34",
    "[2606:4700::1111]": "2606:4700::1111",
    "2606:4700::1111": "2606:4700::1111",
    localhost: "localhost",
    "example.com..": "example.com",
    "": "",
  };
  for (const [host, site] of Object.entries(cases)) it(`${host || "(empty)"} -> ${site || "(empty)"}`, () => assert.equal(registrableDomain(host), site));
  it("takes null and undefined as no host", () => {
    assert.equal(registrableDomain(null), "");
    assert.equal(registrableDomain(undefined), "");
  });
  it("siteOf takes a URL's host", () => {
    assert.equal(siteOf("https://shop.example.co.uk/cart?x=1"), "example.co.uk");
    assert.equal(siteOf("http://[::1]:8080/"), "::1");
    assert.equal(siteOf("not a url"), "");
  });
});
