// What `openbots` with no command does (install-v04 §3.1: `npx openbots` with nothing installed
// sets it up). On a release (not a checkout, not --dev):
//   - set up and started once: `status`;
//   - nothing installed, or a setup that never got as far as its first start (a Ctrl-C, a full
//     disk, a folder it couldn't write: the version is copied first, so the install looks there):
//     `setup` at a terminal, which carries on where the last one stopped (qa-4 f-11);
//   - the same without a terminal (output piped to a file or `tee`, a script): nothing runs, and
//     one line says how to set it up (qa-4 f-04). Setup there would install and start a server
//     nobody asked for by name, so it waits for the word `setup`.
// A checkout or the dev stack: `status`.

/** `{ command: "setup" | "status" }`, or `{ command: null, line }` (say `line`, change nothing, exit 1). */
export function bareCommand({ packaged, dev, installed, started, terminal }) {
  if (!packaged || dev || (installed && started)) return { command: "status" };
  if (terminal) return { command: "setup" };
  const what = installed ? "OpenBots' setup didn't finish on this computer (it stopped before OpenBots first started)" : "OpenBots isn't set up on this computer yet";
  return { command: null, line: `${what}, and this isn't a terminal, so nothing was changed. To ${installed ? "finish" : "set it up"}: run the same command in a terminal, or add \`setup\` to it.` };
}
