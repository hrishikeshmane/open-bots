import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../lib/rightPanelLayout";
import { useNowMinute } from "./useNowMinute";

function Now() {
  return <time>{useNowMinute()}</time>;
}

describe("shell copies for G1/G2", () => {
  it("useNowMinute reads the minute as T3's clock keeps it (YYYY-MM-DDTHH:mm, UTC)", () => {
    const minute = /<time>([^<]*)<\/time>/.exec(renderToStaticMarkup(<Now />))?.[1] ?? "";
    expect(minute).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(Math.abs(Date.parse(`${minute}Z`) - Date.now())).toBeLessThan(120_000);
  });

  it("the right panel goes inline above T3's 980px breakpoint (shell design §4)", () => {
    expect(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY).toBe("(max-width: 980px)");
  });
});
