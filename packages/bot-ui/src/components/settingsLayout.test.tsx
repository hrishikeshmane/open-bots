import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { SettingsRow, SettingsSection } from "./settingsLayout";

describe("the settings type scale (T3 #24865)", () => {
  it("heads a section at text-base, semibold, full colour", () => {
    const html = renderToStaticMarkup(
      <SettingsSection title="Notifications">
        <SettingsRow title="Push" description="Sends to your phone." />
      </SettingsSection>,
    );
    expect(html).toMatch(/<h2 class="flex min-h-7 items-center gap-2 text-base font-semibold text-foreground">Notifications<\/h2>/);
    expect(html).not.toContain("text-foreground/70");
  });

  it("gives a row's description the wider, evenly wrapped, full-muted line", () => {
    const html = renderToStaticMarkup(<SettingsRow title="Push" description="Sends to your phone." />);
    expect(html).toContain('<p class="max-w-2xl text-pretty text-xs leading-normal text-muted-foreground">Sends to your phone.</p>');
    expect(html).toMatch(/data-slot="settings-row" class="group\/settings-row /);
  });
});
