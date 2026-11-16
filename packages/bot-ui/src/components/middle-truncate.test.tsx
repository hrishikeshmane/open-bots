/**
 * bot-ui's MiddleTruncate copy at T3 9e09926d97 (bumped from 88d104a35f; the vendored history is
 * squashed, so no PR numbers): an automatic tail starts on a word, and the markup puts the ellipsis
 * on the tail (`peer-data-overflow:before:content-['…']`) instead of a CSS `truncate` on the head.
 * The DOM fit itself (`data-overflow`, the clip and the slide) is in bot-web's
 * `primitives/LayoutHooks.render.test.tsx`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { MiddleTruncate, splitForMiddleTruncate } from "./middle-truncate";

describe("splitForMiddleTruncate", () => {
  it("moves an automatic tail forward to the next word", () => {
    // The plain 10-character cut would be "open-bots-sta" + "te-machine".
    expect(splitForMiddleTruncate("open-bots-state-machine")).toEqual({ head: "open-bots-state-", tail: "machine" });
  });

  it("falls back to a longer tail when no word starts late enough", () => {
    // The 10-character cut lands inside "mnopqrstuvwxyz" with no break after it, so it reaches back.
    expect(splitForMiddleTruncate("abcdefghijk-mnopqrstuvwxyz")).toEqual({ head: "abcdefghijk-", tail: "mnopqrstuvwxyz" });
  });

  it("keeps the plain cut when it is already on a word", () => {
    expect(splitForMiddleTruncate("abcdefghijklm-0123456789")).toEqual({ head: "abcdefghijklm-", tail: "0123456789" });
  });

  it("never snaps an explicit tail", () => {
    expect(splitForMiddleTruncate("open-bots-state-machine", 10)).toEqual({ head: "open-bots-sta", tail: "te-machine" });
  });
});

describe("MiddleTruncate markup", () => {
  it("clips the head without a CSS ellipsis and gives the tail the ellipsis", () => {
    const html = renderToStaticMarkup(<MiddleTruncate value="open-bots-state-machine" />);
    expect(html).toContain('<span class="peer min-w-0 overflow-hidden whitespace-pre">open-bots-state-</span>');
    expect(html).toContain(`<span class="shrink-0 whitespace-pre peer-data-overflow:before:content-[&#x27;…&#x27;]">machine</span>`);
    expect(html).not.toContain("truncate");
  });

  it("still truncates a short value whole", () => {
    expect(renderToStaticMarkup(<MiddleTruncate value="short" />)).toContain('<span class="min-w-0 truncate">short</span>');
  });

  it("pads cap-aligned spans so descenders survive the cut", () => {
    const html = renderToStaticMarkup(<MiddleTruncate value="open-bots-state-machine" variant="cap-aligned" />);
    expect(html).toContain("[&amp;&gt;span]:-mb-1 [&amp;&gt;span]:pb-1");
  });
});
