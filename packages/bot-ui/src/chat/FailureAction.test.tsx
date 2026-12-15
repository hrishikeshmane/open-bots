import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { FailureAction } from "./FailureAction";

describe("a failure line's action (Retry)", () => {
  it("is 44px to a finger on a phone: tall by its box, wide by an invisible ::after round its word", () => {
    const html = renderToStaticMarkup(
      <FailureAction onClick={() => undefined} testId="composer-attach-retry">
        Retry
      </FailureAction>,
    );
    const classes = /class="([^"]*)"/.exec(html)?.[1]?.split(" ") ?? [];
    expect(classes).toEqual(expect.arrayContaining(["relative", "max-md:min-h-11", "max-md:after:absolute", "max-md:after:-inset-x-1.5"]));
    expect(html).toContain(">Retry</button>");
  });
});
