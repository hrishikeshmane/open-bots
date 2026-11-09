/** EmptyState: Grok's empty state is one sentence where the content would be, one action at most, and nothing that moves on load. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { EmptyState } from "./empty-state";

const ENTRANCE = /\benter-(fade|rise|drop|pop)\b|\banimate-|starting:/;

describe("EmptyState", () => {
  it("is a title, one line and one action on a page, with no entrance motion", () => {
    const html = renderToStaticMarkup(<EmptyState action={<button type="button">Start with OpenBot</button>} line="Start with OpenBot, your assistant." title="No Bots yet" />);
    expect(html).toContain("No Bots yet");
    expect(html).toContain("Start with OpenBot, your assistant.");
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).not.toMatch(ENTRANCE);
    expect(html).not.toMatch(/<svg|<img/);
  });

  it("is just the sentence in a list, with no title", () => {
    const html = renderToStaticMarkup(<EmptyState line="No templates match “zzzz”." variant="inline" />);
    expect(html).toContain("No templates match “zzzz”.");
    expect(html).not.toContain("empty-title");
    expect(html).not.toMatch(ENTRANCE);
  });
});
