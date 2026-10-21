// The registrable domain ("site") of a host, from a vendored, trimmed Public Suffix List
// (public_suffix_list.dat next to this file: the ICANN section plus the private entries of hosting
// platforms whose subdomains are other people's sites; its header names the upstream date and
// sha256). Pure and synchronous: the list is read once, when this module loads.
//
// The algorithm is the list's own (https://publicsuffix.org/list/): the longest matching rule
// wins, an exception rule (`!x`) beats the wildcard it carves out of, and with no rule the public
// suffix is the last label (the implicit `*`). The registrable domain is the public suffix plus
// one label; a host that is itself a public suffix (`github.io`, `co.uk`) is its own site.
import * as fs from "node:fs";
import * as net from "node:net";
import { domainToASCII } from "node:url";

export const PSL_FILE = new URL("./public_suffix_list.dat", import.meta.url);

/** The rules of a list's text: `{ rules, wildcards, exceptions }` (Sets of suffixes, ASCII). */
export function parseSuffixList(text) {
  const rules = new Set();
  const wildcards = new Set();
  const exceptions = new Set();
  for (const raw of String(text).split("\n")) {
    const line = raw.trim().split(/\s/)[0];
    if (line === "" || line.startsWith("//")) continue;
    const rule = line.toLowerCase();
    if (rule.startsWith("!")) exceptions.add(rule.slice(1));
    else if (rule.startsWith("*.")) wildcards.add(rule.slice(2));
    else rules.add(rule);
  }
  return { rules, wildcards, exceptions };
}

const LIST = parseSuffixList(fs.readFileSync(PSL_FILE, "utf8"));
/** How many rules the vendored list holds (tests: it loaded). */
export const PSL_RULES = LIST.rules.size + LIST.wildcards.size + LIST.exceptions.size;

/** How many labels of `labels` the public suffix takes (at least 1). */
function suffixLength(labels, list) {
  for (let index = 0; index < labels.length; index += 1) {
    const suffix = labels.slice(index).join(".");
    // An exception names a registrable domain: its public suffix is the rest after its first label.
    if (list.exceptions.has(suffix)) return labels.length - index - 1;
    if (list.rules.has(suffix)) return labels.length - index;
    if (index + 1 < labels.length && list.wildcards.has(labels.slice(index + 1).join("."))) return labels.length - index;
  }
  return 1;
}

/**
 * The registrable domain ("site") of a host: an IP address as itself (no brackets), else its
 * public suffix plus one label. Lowercased, without a trailing dot; an internationalized name in
 * its ASCII form. A host that is a public suffix is its own site.
 */
export function registrableDomain(host, list = LIST) {
  let bare = String(host ?? "").trim().replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (bare === "" || net.isIP(bare)) return bare;
  if (!/^[\x00-\x7f]*$/.test(bare)) bare = domainToASCII(bare) || bare;
  const labels = bare.split(".").filter(Boolean);
  if (labels.length === 0) return "";
  const take = Math.min(labels.length, suffixLength(labels, list) + 1);
  return labels.slice(-take).join(".");
}

/** The site of a URL (registrableDomain of its host), or "" for one without a host. */
export function siteOf(url) {
  try {
    return registrableDomain(new URL(url).hostname);
  } catch {
    return "";
  }
}
