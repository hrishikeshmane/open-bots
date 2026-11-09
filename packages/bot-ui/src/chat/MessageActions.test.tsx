import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { MessageToolbar } from "./MessageActions";

const toolbar = (extra: { readonly onReadAloud?: () => void; readonly readingAloud?: boolean; readonly onSendAgain?: () => void }) =>
  renderToStaticMarkup(<MessageToolbar onCopy={() => true} onQuote={() => undefined} onReact={() => undefined} reaction={null} reactions={["👍"]} time={null} {...extra} />);

describe("the message tray (Grok's: React, Reply, ⋯)", () => {
  it("shows three buttons, out of the tab order; Copy, Send again and Read aloud wait in ⋯", () => {
    const html = toolbar({ onReadAloud: () => undefined, onSendAgain: () => undefined });
    expect([...html.matchAll(/aria-label="([^"]+)"/g)].map((match) => match[1]).filter((label) => label !== "Message actions")).toEqual(["React", "Reply", "More actions"]);
    expect([...html.matchAll(/<button[^>]*>/g)].every((match) => match[0].includes('tabindex="-1"'))).toBe(true);
    for (const id of ["message-copy", "message-send-again", "message-read-aloud"]) expect(html).not.toContain(id);
  });

  it("stays shown while it reads aloud", () => {
    expect(toolbar({ onReadAloud: () => undefined })).not.toMatch(/class="[^"]*pointer-events-auto opacity-100[^"]*" data-testid="message-toolbar"/);
    expect(toolbar({ onReadAloud: () => undefined, readingAloud: true })).toMatch(/class="[^"]*pointer-events-auto opacity-100[^"]*" data-testid="message-toolbar"/);
  });
});
