// @vitest-environment jsdom
/**
 * The "waiting on your computer" / offline banner once printed the backticks around
 * `openbots start`. Its copy goes through CodeText (ReachBanner, and
 * ConnectionNotice off the chat screens): every command reads as code, no state shows a backtick.
 * On this computer the start command is its own line with Copy (`command`), not in the sentence.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { reachCopy } from "../../lib/reach";
import { CodeText } from "../connection/ui";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: Array<{ root: Root; host: HTMLElement }> = [];

function render(text: string): HTMLElement {
  const host = document.createElement("p");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(createElement(CodeText, { text })));
  mounted.push({ root, host });
  return host;
}

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount());
    host.remove();
  }
});

describe("the reach banner's copy renders its commands as code", () => {
  it("in every state, here or remote, waiting or not, saved or not, installed or dev", () => {
    let withCommand = 0;
    for (const state of ["phone-offline", "computer-unreachable", "server-down"] as const) {
      for (const local of [true, false]) {
        for (const waiting of [null, "Chief of Staff"]) {
          for (const saved of [true, false]) {
            for (const cli of ["openbots", "npm run openbots --"]) {
              const copy = reachCopy(state, { local, waiting, saved, cli });
              const host = render(copy.body);
              const label = `${state} local=${local} waiting=${waiting} saved=${saved} ${cli}`;
              expect(host.textContent, label).not.toContain("`");
              expect(copy.title, label).not.toContain("`");
              const codes = [...host.querySelectorAll("code")].map((code) => code.textContent);
              if (copy.body.includes("`")) {
                withCommand += 1;
                // The computer down: start it; it answers but its server doesn't: `status` says why (qa-3 h-14).
                expect(codes, label).toEqual([`${cli} ${state === "server-down" ? "status" : "start"}`]);
              } else {
                expect(codes, label).toEqual([]);
              }
            }
          }
        }
      }
    }
    expect(withCommand).toBeGreaterThan(0);
  });

  it("the shot's banner: a Bot waits, and OpenBots isn't running on this computer (the command goes in its own copyable line)", () => {
    const copy = reachCopy("computer-unreachable", { local: true, waiting: "Chief of Staff", saved: true, cli: "openbots" });
    expect(copy.title).toBe("Chief of Staff is waiting, but OpenBots isn't running");
    expect(copy.command).toBe("openbots start");
    const host = render(copy.body);
    expect(host.querySelector("code")).toBeNull();
    expect(host.textContent).toBe("Start it by running this on this computer. This page reconnects by itself. Until then this is the copy of the app saved here, and nothing can be answered.");
  });
});
