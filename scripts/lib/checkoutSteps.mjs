// What `npm run setup` tells a person to run next to use OpenBots from a clone. The same steps,
// in the same order, as the code block in docs/guide/install.md "From a checkout" (a test keeps
// them equal): a never-set-up install needs `openbots setup`, never a bare `openbots start`.
export const CHECKOUT_NEXT_STEPS = Object.freeze(["npm run build", "npm run install-cli", 'export PATH="$HOME/.local/bin:$PATH"', "openbots setup"]);

export const CHECKOUT_NEXT_LINE = "next, to use OpenBots: `npm run build`, then `npm run install-cli` (puts `openbots` in ~/.local/bin), then `export PATH=\"$HOME/.local/bin:$PATH\"` if it says that isn't on your PATH (a Mac's isn't), then `openbots setup` (it starts OpenBots and opens it, signed in; docs/guide/install.md)";
