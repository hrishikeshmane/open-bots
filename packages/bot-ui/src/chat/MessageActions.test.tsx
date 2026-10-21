import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { MessageToolbar } from "./MessageActions";

const toolbar = (extra: { readonly onReadAloud?: () => void; readonly readingAloud?: boolean }) =>
  renderToStaticMarkup(<MessageToolbar onCopy={() => true} onQuote={() => undefined} onReact={() => undefined} reaction={null} reactions={["👍"]} time={null} {...extra} />);

describe("the message toolbar's Read aloud", () => {
  it("is there only when the caller can read aloud", () => {
    expect(toolbar({})).not.toContain("message-read-aloud");
    const html = toolbar({ onReadAloud: () => undefined });
    expect(html).toMatch(/aria-label="Read aloud" aria-pressed="false"[^>]*data-testid="message-read-aloud"/);
  });

  it("says Stop reading, pressed, and stays shown while it reads", () => {
    const html = toolbar({ onReadAloud: () => undefined, readingAloud: true });
    expect(html).toMatch(/aria-label="Stop reading" aria-pressed="true"[^>]*data-testid="message-read-aloud"/);
    expect(html).toMatch(/class="[^"]*pointer-events-auto opacity-100[^"]*" data-testid="message-toolbar"/);
  });
});
