// What to say when the folder with the `openbots` command is not on PATH: one sentence, for the
// person's own shell, used by `openbots setup` and by a checkout's `npm run install-cli` alike.
import * as os from "node:os";
import * as path from "node:path";

/**
 * The line to paste and the file to paste it in, for `$SHELL`: the file it reads at a new terminal
 * (a Mac's zsh was once told ~/.bashrc). Bash on a Mac reads ~/.bash_profile, since Terminal starts
 * a login shell. Another shell, or none: both usual files. A folder inside the home is written
 * `$HOME/…` in the line (it works in any startup file, and is what the README shows) and `~/…` in the words.
 */
export function pathAdvice(dir, { shell = process.env.SHELL ?? "", platform = process.platform, home = os.homedir() } = {}) {
  const inHome = typeof home === "string" && home !== "" && home !== path.sep && dir.startsWith(`${home}${path.sep}`);
  const shown = inHome ? `~${dir.slice(home.length)}` : dir;
  const pasted = inHome ? `$HOME${dir.slice(home.length)}` : dir;
  const line = `export PATH="${pasted}:$PATH"`;
  const name = path.basename(shell);
  if (name === "zsh") return `${shown} is not on your PATH: add \`${line}\` to ~/.zshrc, then open a new terminal`;
  if (name === "bash") return `${shown} is not on your PATH: add \`${line}\` to ${platform === "darwin" ? "~/.bash_profile" : "~/.bashrc"}, then open a new terminal`;
  if (name === "fish") return `${shown} is not on your PATH: add \`fish_add_path ${pasted}\` to ~/.config/fish/config.fish, then open a new terminal`;
  return `${shown} is not on your PATH: add \`${line}\` to your shell's rc file (~/.bashrc, ~/.zshrc), then open a new shell`;
}
