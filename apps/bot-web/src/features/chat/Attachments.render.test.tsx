/**
 * A user's image thumbnails decode off the main thread (T3 #19923) and sit on their own layer, so
 * a repaint nearby can't warp them (#26308).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../connection/client", () => ({ t3: { thread: { attachmentUrlAtom: () => null } } }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => ({ status: "ready", url: "https://files.example/a.png?sig=1" }) }));

const { AttachmentStrip } = await import("./Attachments");

describe("image attachments", () => {
  it("decode asynchronously on their own layer", () => {
    const html = renderToStaticMarkup(
      <AttachmentStrip environmentId={"env" as never} attachments={[{ id: "a1", type: "image", name: "receipt.png", mimeType: "image/png", sizeBytes: 2048 }]} />,
    );
    expect(html).toMatch(/<img[^>]*decoding="async"/);
    expect(html).toMatch(/<img[^>]*class="[^"]*\btransform-gpu\b/);
  });
});
