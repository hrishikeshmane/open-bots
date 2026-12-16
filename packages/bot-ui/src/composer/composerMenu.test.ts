/** The composer's `/` and `@` menu: when it opens, what it lists for a query, what a pick writes. */
import { describe, expect, it } from "vite-plus/test";

import { applyComposerMenuItem, detectComposerTrigger, searchComposerMenuItems, type ComposerMenuItem } from "./composerSlashCommandSearch";

const action = (label: string, keywords: ReadonlyArray<string> = []): ComposerMenuItem => ({ id: `action:${label}`, type: "action", label, description: "", keywords, run: () => undefined });
const prompt = (name: string, description: string, kind: "command" | "skill" = "command"): ComposerMenuItem => ({ id: `prompt:${name}`, type: "prompt", kind, name, label: `/${name}`, description });
const items = [action("Start fresh…", ["new", "clear"]), action("New routine…", ["schedule"]), prompt("compact", "Summarise the conversation"), prompt("review", "Review the changes"), prompt("pdf-tools", "Work with PDF files", "skill")];
const labels = (list: ReadonlyArray<ComposerMenuItem>) => list.map((item) => item.label);

describe("when the menu opens", () => {
  it("opens for / at the start of the message only", () => {
    expect(detectComposerTrigger("/", 1, { mentions: false })).toEqual({ kind: "slash", query: "", start: 0, end: 1 });
    expect(detectComposerTrigger("  /rev", 6, { mentions: false })).toEqual({ kind: "slash", query: "rev", start: 2, end: 6 });
    expect(detectComposerTrigger("see a/b", 7, { mentions: false })).toBeNull();
    expect(detectComposerTrigger("hi /rev", 7, { mentions: false })).toBeNull();
  });

  it("closes once the command has a space after it (\"/approve send it\" is just text)", () => {
    expect(detectComposerTrigger("/approve send it", 16, { mentions: false })).toBeNull();
    expect(detectComposerTrigger("/approve", 8, { mentions: false })?.query).toBe("approve");
  });

  it("stays open across a space while the words are the start of one of the chat's own actions (\"/start fresh\" picks it)", () => {
    const phrases = ["Start fresh…", "New routine…"];
    expect(detectComposerTrigger("/start fr", 9, { mentions: false, phrases })).toEqual({ kind: "slash", query: "start fr", start: 0, end: 9 });
    expect(labels(searchComposerMenuItems(items, "start fr"))[0]).toBe("Start fresh…");
    expect(detectComposerTrigger("/New routine", 12, { mentions: false, phrases })?.query).toBe("New routine");
    // Anything else after a space is the message's words, as before.
    expect(detectComposerTrigger("/approve send it", 16, { mentions: false, phrases })).toBeNull();
    expect(detectComposerTrigger("/start fresh please", 19, { mentions: false, phrases })).toBeNull();
    expect(detectComposerTrigger("/start fr", 9, { mentions: false })).toBeNull();
  });

  it("opens for @ only where members can be mentioned, and never inside an email address", () => {
    expect(detectComposerTrigger("Ask @wr", 7, { mentions: true })).toEqual({ kind: "mention", query: "wr", start: 4, end: 7 });
    expect(detectComposerTrigger("Ask @wr", 7, { mentions: false })).toBeNull();
    expect(detectComposerTrigger("mail ana@wr", 11, { mentions: true })).toBeNull();
  });
});

describe("what / lists", () => {
  it("lists everything, in order, for a bare /", () => {
    expect(labels(searchComposerMenuItems(items, ""))).toEqual(labels(items));
  });

  it("puts a prefix match first and drops what doesn't match", () => {
    expect(labels(searchComposerMenuItems(items, "rev"))).toEqual(["/review"]);
    expect(labels(searchComposerMenuItems(items, "/comp"))[0]).toBe("/compact");
    expect(labels(searchComposerMenuItems(items, "zzz"))).toEqual([]);
  });

  it("matches accented names and descriptions however they are composed (T3 #48611)", () => {
    const accented = [prompt("résumé", "Résume la conversation"), prompt("plan", "Prépare un plan".normalize("NFD"))];
    expect(labels(searchComposerMenuItems(accented, "résumé".normalize("NFD")))).toEqual(["/résumé"]);
    expect(labels(searchComposerMenuItems(accented, "prépare"))).toEqual(["/plan"]);
  });

  it("finds an action by its keywords and a prompt by its description", () => {
    expect(labels(searchComposerMenuItems(items, "clear"))).toContain("Start fresh…");
    expect(labels(searchComposerMenuItems(items, "schedule"))).toEqual(["New routine…"]);
    expect(labels(searchComposerMenuItems(items, "summarise"))).toEqual(["/compact"]);
  });
});

describe("what a pick writes", () => {
  it("writes a prompt as /name and a space, the caret after it", () => {
    const trigger = detectComposerTrigger("/rev", 4, { mentions: false })!;
    expect(applyComposerMenuItem("/rev", trigger, prompt("review", ""))).toEqual({ text: "/review ", caret: 8 });
  });

  it("takes the typed /query out for an action", () => {
    const trigger = detectComposerTrigger("/fre", 4, { mentions: false })!;
    expect(applyComposerMenuItem("/fre", trigger, action("Start fresh…"))).toEqual({ text: "", caret: 0 });
  });

  it("writes a mention without doubling a space already there", () => {
    const member: ComposerMenuItem = { id: "m", type: "mention", mention: "Writer", label: "Writer", description: "" };
    const trigger = detectComposerTrigger("Ask @wr please", 7, { mentions: true })!;
    expect(applyComposerMenuItem("Ask @wr please", trigger, member)).toEqual({ text: "Ask @Writer please", caret: 12 });
  });
});
