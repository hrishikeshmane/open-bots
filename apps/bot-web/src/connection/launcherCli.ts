import { runtimeConfig } from "./runtimeConfig";

/**
 * The launcher CLI for hints: the checkout's `npm run openbots --` in a dev build (or a dev-mode
 * launcher's bundle), `openbots` otherwise; the pair command for this page's port. Every hint that
 * names a command goes through this, so an installed user is never told to run a contributor's script.
 */
export function launcherCli(): { readonly cli: string; readonly pairCommand: string; readonly openCommand: string; readonly phoneUrlCommand: string; readonly pairPhoneCommand: string } {
  const dev = import.meta.env.DEV || runtimeConfig().allowAnyBotProvider === true;
  const cli = dev ? "npm run openbots --" : "openbots";
  // An installed copy's `pair` and `open` read the ports its `start` recorded, so it needs no flag
  // (and refuses another web port); a checkout's dev stacks share the CLI, so theirs name the port.
  const port = typeof window === "undefined" || !dev ? "" : window.location.port;
  return {
    cli,
    pairCommand: port && port !== "5174" ? `${cli} pair --web-port ${port}` : `${cli} pair`,
    // Opens a fresh paired link in the server's browser (prints it where there is none).
    openCommand: port && port !== "5174" ? `${cli} open --web-port ${port}` : `${cli} open`,
    phoneUrlCommand: `${cli} url`,
    pairPhoneCommand: `${cli} pair --phone`,
  };
}
