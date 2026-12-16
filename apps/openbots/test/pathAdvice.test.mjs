import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { pathAdvice } from "../src/pathAdvice.mjs";

describe("pathAdvice: what setup and install-cli say when the command's folder isn't on PATH", () => {
  it("writes a folder in the home as ~ to read and $HOME to paste, as the README shows", () => {
    assert.equal(pathAdvice("/home/sam/.local/bin", { shell: "/bin/bash", platform: "linux", home: "/home/sam" }), '~/.local/bin is not on your PATH: add `export PATH="$HOME/.local/bin:$PATH"` to ~/.bashrc, then open a new terminal');
    assert.equal(pathAdvice("/Users/sam/.local/bin", { shell: "/bin/zsh", platform: "darwin", home: "/Users/sam" }), '~/.local/bin is not on your PATH: add `export PATH="$HOME/.local/bin:$PATH"` to ~/.zshrc, then open a new terminal');
    assert.equal(pathAdvice("/Users/sam/.local/bin", { shell: "/bin/bash", platform: "darwin", home: "/Users/sam" }), '~/.local/bin is not on your PATH: add `export PATH="$HOME/.local/bin:$PATH"` to ~/.bash_profile, then open a new terminal');
    assert.equal(pathAdvice("/home/sam/bin", { shell: "/usr/bin/fish", platform: "linux", home: "/home/sam" }), "~/bin is not on your PATH: add `fish_add_path $HOME/bin` to ~/.config/fish/config.fish, then open a new terminal");
  });

  it("names a folder outside the home as it is, and a home that only prefixes it is not the home", () => {
    assert.equal(pathAdvice("/opt/openbots/bin", { shell: "/bin/zsh", platform: "linux", home: "/home/sam" }), '/opt/openbots/bin is not on your PATH: add `export PATH="/opt/openbots/bin:$PATH"` to ~/.zshrc, then open a new terminal');
    assert.equal(pathAdvice("/home/samuel/bin", { shell: "/bin/zsh", platform: "linux", home: "/home/sam" }), '/home/samuel/bin is not on your PATH: add `export PATH="/home/samuel/bin:$PATH"` to ~/.zshrc, then open a new terminal');
    assert.match(pathAdvice("/home/sam/.local/bin", { shell: "", platform: "linux", home: "/home/sam" }), /to your shell's rc file \(~\/\.bashrc, ~\/\.zshrc\), then open a new shell$/);
  });
});
