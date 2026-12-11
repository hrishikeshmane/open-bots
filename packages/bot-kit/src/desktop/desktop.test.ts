import { describe, expect, it } from "vite-plus/test";

import { botTools, callRefusal, DRIVER_TOOLS, desktopManifest, NEVER_TOOLS, refusedApp, type DesktopApp, type DesktopGrant } from "./index.ts";

const editor: DesktopApp = { platform: "linux", name: "Text Editor", executable: "/usr/bin/gnome-text-editor" };
const notes: DesktopApp = { platform: "macos", name: "Notes", bundleId: "com.apple.Notes" };
const grant = (apps: ReadonlyArray<DesktopApp>, extra: Partial<DesktopGrant> = {}): DesktopGrant => ({ apps, wholeScreen: false, clipboard: false, ...extra });

const manifest = (g: DesktopGrant, platform: "macos" | "linux") => {
  const result = desktopManifest(g, platform);
  if (!result.ok) throw new Error(result.reason);
  return result.text;
};
const allowedTools = (text: string): ReadonlyArray<string> => [...text.matchAll(/^ {4}- ([a-z_]+)$/gm)].map((match) => match[1] ?? "");

describe("desktopManifest", () => {
  it("writes a version 3 manifest: one Linux app by its executable, no screen, no clipboard, no files, an expiry", () => {
    expect(manifest(grant([editor]), "linux")).toBe(
      [
        "# Written by OpenBots for one Bot. Deny by default: only these tools, apps and switches.",
        "version: 3",
        "expires_after: 480m",
        "idle_timeout: 15m",
        "allow:",
        "  tools:",
        "    - list_apps",
        "    - list_windows",
        "    - get_window_state",
        "    - zoom",
        "    - verify_state",
        "    - click",
        "    - double_click",
        "    - right_click",
        "    - scroll",
        "    - type_text",
        "    - press_key",
        "    - hotkey",
        "    - set_value",
        "    - invoke_menu",
        "    - launch_app",
        "    - start_session",
        "    - end_session",
        "resources:",
        "  apps:",
        '    - executable: "/usr/bin/gnome-text-editor"',
        "      launch: true",
        "      windows: all",
        "      terminate: deny",
        "  desktop:",
        "    display: false",
        "",
      ].join("\n"),
    );
  });

  it("names a macOS app by its bundle id", () => {
    const text = manifest(grant([notes]), "macos");
    expect(text).toContain('    - bundle_id: "com.apple.Notes"\n      launch: true\n      windows: all\n      terminate: deny\n');
    expect(text).not.toContain("executable:");
  });

  it("never declares a mode, an ask list, files, a browser, processes or driver settings", () => {
    const text = manifest(grant([editor], { clipboard: true, wholeScreen: true }), "linux");
    for (const key of ["mode:", "ask:", "deny:", "files:", "browser:", "origins:", "processes:", "driver_configuration:", "computer_history:", "terminate: any", "terminate: driver_launched"]) {
      expect(text).not.toContain(key);
    }
  });

  it("lets the Bot see the whole screen and use the clipboard (text only) only when granted", () => {
    const plain = manifest(grant([editor]), "linux");
    expect(plain).toContain("  desktop:\n    display: false\n");
    expect(plain).not.toContain("clipboard");
    expect(allowedTools(plain)).not.toContain("get_desktop_state");

    const both = manifest(grant([editor], { clipboard: true, wholeScreen: true }), "linux");
    expect(both).toContain("  desktop:\n    display: true\n");
    expect(both).toContain("  clipboard:\n    system_clipboard:\n      content_kind: [text]\n");
    expect(allowedTools(both)).toEqual(expect.arrayContaining(["clipboard_read", "clipboard_write", "get_desktop_state", "get_screen_size"]));
  });

  it("sets the expiry and idle timeout the driver requires, within its limits", () => {
    expect(manifest(grant([editor], { expiresAfterMinutes: 60, idleTimeoutMinutes: 5 }), "linux")).toContain("expires_after: 60m\nidle_timeout: 5m\n");
    expect(manifest(grant([editor], { expiresAfterMinutes: 10 }), "linux")).toContain("expires_after: 10m\nidle_timeout: 10m\n");
    for (const bad of [{ expiresAfterMinutes: 0 }, { expiresAfterMinutes: 1441 }, { expiresAfterMinutes: 1.5 }, { idleTimeoutMinutes: 0 }, { expiresAfterMinutes: 30, idleTimeoutMinutes: 31 }]) {
      expect(desktopManifest(grant([editor], bad), "linux").ok).toBe(false);
    }
  });

  it("allows only reviewed tools: never scripts, batches, the owner's browser, raw pointer, settings or installs", () => {
    const tools = allowedTools(manifest(grant([editor], { clipboard: true, wholeScreen: true }), "linux"));
    for (const tool of tools) expect(DRIVER_TOOLS[tool], tool).not.toBe("never");
    for (const never of ["run_script", "run_steps", "page", "browser_navigate", "browser_prepare", "move_cursor", "drag", "kill_app", "set_config", "install_extension", "parse_visual_regions", "check_permissions", "start_recording"]) {
      expect(tools).not.toContain(never);
    }
  });

  it("refuses to write a manifest that would name nothing, the wrong platform or a refused app", () => {
    expect(desktopManifest(grant([]), "linux")).toEqual({ ok: false, reason: "Pick at least one app." });
    expect(desktopManifest(grant([notes]), "linux").ok).toBe(false);
    expect(desktopManifest(grant([editor, editor]), "linux").ok).toBe(false);
    expect(desktopManifest(grant([{ platform: "linux", name: "Terminal", executable: "/usr/bin/gnome-terminal" }]), "linux")).toMatchObject({ ok: false });
    expect(desktopManifest(grant([notes]), "windows" as never).ok).toBe(false);
  });

  it("cannot be widened by a crafted name or path: no new keys, no relative or dotted paths", () => {
    const crafted: ReadonlyArray<DesktopApp> = [
      { platform: "linux", name: "x", executable: '/usr/bin/a"\n  desktop:\n    display: true' },
      { platform: "linux", name: "x", executable: "usr/bin/editor" },
      { platform: "linux", name: "x", executable: "/usr/bin/../bin/bash" },
      { platform: "linux", name: "x", executable: "/usr/bin/./editor" },
      { platform: "linux", name: "x", executable: "/" },
      { platform: "linux", name: "line\nbreak", executable: "/usr/bin/editor" },
    ];
    for (const app of crafted) expect(desktopManifest(grant([app]), "linux").ok, JSON.stringify(app)).toBe(false);
    for (const bundleId of ["com.example.Editor\n  clipboard:", "notabundle", "com.example.*", 'com.example."x"']) {
      expect(desktopManifest(grant([{ platform: "macos", name: "x", bundleId }]), "macos").ok, bundleId).toBe(false);
    }
    // A path with a space or a quote stays one quoted scalar.
    expect(manifest(grant([{ platform: "linux", name: "My App", executable: '/opt/My App/bin/my"app' }]), "linux")).toContain('    - executable: "/opt/My App/bin/my\\"app"\n');
  });

  it("ignores anything a grant carries beyond its own fields", () => {
    const loose = { ...grant([editor]), files: { write: ["/"] }, display: true, mode: "unrestricted", allow: ["run_script"] } as DesktopGrant;
    expect(manifest(loose, "linux")).toBe(manifest(grant([editor]), "linux"));
  });
});

describe("refusedApp", () => {
  it("refuses terminals, shells and interpreters, browsers, password managers, file managers and settings, and the driver", () => {
    const linux = (executable: string): DesktopApp => ({ platform: "linux", name: "x", executable });
    const mac = (bundleId: string): DesktopApp => ({ platform: "macos", name: "x", bundleId });
    expect(refusedApp(linux("/usr/bin/bash"))).toBe("shell");
    expect(refusedApp(linux("/usr/bin/python3.12"))).toBe("shell");
    expect(refusedApp(linux("/usr/bin/gnome-terminal"))).toBe("shell");
    expect(refusedApp(linux("/usr/bin/flatpak"))).toBe("shell");
    expect(refusedApp(linux("/usr/bin/firefox"))).toBe("browser");
    expect(refusedApp(linux("/opt/google/chrome/google-chrome"))).toBe("browser");
    expect(refusedApp(linux("/usr/bin/keepassxc"))).toBe("secrets");
    expect(refusedApp(linux("/usr/bin/nautilus"))).toBe("system");
    expect(refusedApp(linux("/home/x/.local/bin/cua-driver"))).toBe("self");
    expect(refusedApp(mac("com.apple.Terminal"))).toBe("shell");
    expect(refusedApp(mac("com.googlecode.iterm2"))).toBe("shell");
    expect(refusedApp(mac("com.apple.Safari"))).toBe("browser");
    expect(refusedApp(mac("com.google.Chrome.canary"))).toBe("browser");
    expect(refusedApp(mac("com.1password.1password"))).toBe("secrets");
    expect(refusedApp(mac("com.apple.systempreferences"))).toBe("system");
    expect(refusedApp(mac("com.apple.finder"))).toBe("system");
    expect(refusedApp(mac("com.trycua.driver"))).toBe("self");
    expect(refusedApp(mac("com.openbots.desktop"))).toBe("self");
  });

  it("lets the owner pick ordinary apps", () => {
    expect(refusedApp(editor)).toBeNull();
    expect(refusedApp(notes)).toBeNull();
    expect(refusedApp({ platform: "linux", name: "LibreOffice", executable: "/usr/lib/libreoffice/program/soffice.bin" })).toBeNull();
    expect(refusedApp({ platform: "macos", name: "Numbers", bundleId: "com.apple.iWork.Numbers" })).toBeNull();
  });
});

describe("the driver's tools", () => {
  it("lists every tool the driver serves exactly once (68 in its reference)", () => {
    expect(Object.keys(DRIVER_TOOLS)).toHaveLength(68);
  });

  it("gives a Bot its read and act tools, the clipboard and the whole screen only when granted", () => {
    expect(botTools({ clipboard: false, wholeScreen: false })).toEqual([
      "list_apps", "list_windows", "get_window_state", "zoom", "verify_state",
      "click", "double_click", "right_click", "scroll", "type_text", "press_key", "hotkey", "set_value", "invoke_menu", "launch_app",
    ]);
    expect(botTools({ clipboard: true, wholeScreen: false })).toContain("clipboard_write");
    expect(botTools({ clipboard: false, wholeScreen: true })).toContain("get_desktop_state");
    for (const tool of botTools({ clipboard: true, wholeScreen: true })) expect(NEVER_TOOLS).not.toContain(tool);
    expect(NEVER_TOOLS).toEqual(expect.arrayContaining(["run_script", "start_session", "browser_navigate", "install_extension"]));
  });
});

describe("callRefusal", () => {
  const g = grant([editor]);

  it("passes an ordinary call in an allowed app's window", () => {
    expect(callRefusal("click", { target: { kind: "window", pid: 10, window_id: 2 }, element_token: "e1" }, g)).toBeNull();
    expect(callRefusal("get_window_state", { pid: 10, window_id: 2 }, g)).toBeNull();
    expect(callRefusal("launch_app", { path: "/usr/bin/gnome-text-editor" }, g)).toBeNull();
    expect(callRefusal("launch_app", { path: "/usr/bin/gnome-text-editor", additional_arguments: [] }, g)).toBeNull();
  });

  it("refuses tools a Bot never gets, and the clipboard or the whole screen when not granted", () => {
    expect(callRefusal("run_script", {}, g)).toMatch(/isn't available/);
    expect(callRefusal("start_session", {}, g)).toMatch(/isn't available/);
    expect(callRefusal("made_up_tool", {}, g)).toMatch(/isn't available/);
    expect(callRefusal("clipboard_read", {}, g)).toBe("The clipboard is off for this Bot.");
    expect(callRefusal("get_desktop_state", {}, g)).toMatch(/whole screen/);
    expect(callRefusal("clipboard_read", {}, { ...g, clipboard: true })).toBeNull();
  });

  it("refuses what the manifest does not constrain: launch arguments and URLs, files, the foreground, the desktop target", () => {
    expect(callRefusal("launch_app", { path: "/usr/bin/gnome-text-editor", additional_arguments: ["--exec", "sh"] }, g)).toMatch(/without additional_arguments/);
    expect(callRefusal("launch_app", { bundle_id: "com.apple.Notes", urls: ["file:///etc/passwd"] }, g)).toMatch(/without urls/);
    expect(callRefusal("get_window_state", { pid: 1, window_id: 1, screenshot_out_file: "/tmp/x.png" }, g)).toMatch(/files/);
    expect(callRefusal("clipboard_write", { image_path: "/etc/shadow" }, { ...g, clipboard: true })).toMatch(/files/);
    expect(callRefusal("type_text", { text: "hi", delivery_mode: "foreground" }, g)).toMatch(/background only/);
    expect(callRefusal("click", { target: { kind: "desktop", display_id: "primary" } }, g)).toMatch(/whole screen/);
    expect(callRefusal("click", { target: { kind: "desktop", display_id: "primary" } }, { ...g, wholeScreen: true })).toBeNull();
    expect(callRefusal("click", "not an object", g)).toMatch(/object/);
  });
});
