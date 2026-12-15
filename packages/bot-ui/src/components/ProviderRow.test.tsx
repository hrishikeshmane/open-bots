import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { ProviderRow, type ProviderStatusKey } from "./ProviderRow";

const row = (status: ProviderStatusKey) =>
  renderToStaticMarkup(<ProviderRow icon={null} displayName="Claude" status={status} headline="Sign-in not checked yet" detail="run a check" />);

describe("the provider row on a phone", () => {
  it("opens from anywhere on its 72px row: the open button's ::after takes the row's padding", () => {
    const html = renderToStaticMarkup(
      <ProviderRow icon={null} displayName="Claude" status="ready" headline="Off" onOpenChange={() => undefined} open={false}>
        <p>checks</p>
      </ProviderRow>,
    );
    const button = /<button[^>]*aria-label="Claude: Off"[^>]*>/.exec(html)?.[0] ?? "";
    expect(button).toContain("max-md:after:absolute");
    expect(button).toContain("max-md:after:-inset-y-3");
    expect(html).toContain("min-h-18 items-center gap-3 px-3 py-3");
  });
});

describe("the provider row's status (T3 #18623 neutral)", () => {
  it("shows no dot and no detail while a check hasn't run", () => {
    const html = row("neutral");
    expect(html).toContain('data-status="neutral"');
    expect(html).not.toContain("rounded-full");
    expect(html).not.toContain("run a check");
  });

  it("keeps the dot and the detail for what needs attention", () => {
    for (const status of ["warning", "error"] as const) {
      const html = row(status);
      expect(html).toContain("size-1.5 shrink-0 rounded-full");
      expect(html).toContain("Sign-in not checked yet · run a check");
    }
  });
});
