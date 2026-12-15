# Contributing

## Set up a checkout

You need git and Node 26.14.0 on a Mac or Linux. The repo's `.nvmrc` names that version.

```sh
git clone https://github.com/hrishikeshmane/open-bots openbots && cd openbots
nvm install && nvm use          # or: fnm use, or mise
npm install -g corepack         # Node 26 doesn't include it; it brings pnpm
npm run setup                   # takes a few minutes the first time
npm run dev                     # a dev server with a fake agent, plus the web app
```

`npm run dev` opens a sign-in link for the web app at http://127.0.0.1:5174.
The dev server uses port 4773 and keeps its data in `~/opne-bots-dev`, so it doesn't touch an OpenBots you already run.
`npm run openbots -- stop` stops it. Run `npm run check` before you send a change.

Then read [AGENTS.md](AGENTS.md). It has the rules every change follows, the commands, and the
per-area guides in [docs/dev/](docs/dev/README.md). If you work through a coding agent, point it at
AGENTS.md first.

## Read this first

OpenBots is in a private beta with a small team and little review time. Opening a pull request does
not mean we review or merge it. We may close it, ask for a smaller scope, or build the idea
another way later.

Focused bug fixes, reliability fixes and performance work are the most likely to land. New
features, rewrites and unrelated cleanup are the least likely, unless we agreed on them first.

Report bugs in issues. Search the open issues and [the beta guide](docs/beta.md) before you start.

## Agree on the problem before you build

For a feature or a change to how OpenBots behaves, open an issue first and wait until a maintainer
agrees on the direction and the scope. Link that agreement in your pull request.

A small fix for an obvious bug needs no issue. Say what was broken and how the fix repairs it.

OpenBots builds on T3 Code. Before you build something, check whether T3 Code already has it in
`vendor/t3code`. AGENTS.md's "Reuse T3 first" rule explains how to use T3's piece instead.

## Solve one problem per pull request

Split a pull request that fixes two independent problems, even when both fixes are good. Include
everything that one problem needs: code, tests and docs. Send an adjacent cleanup as its own pull
request.

When a change alters how something works for the people who use it, update the guide in
[docs/guide/](docs/guide/README.md). When it changes how the code works, update the matching guide
in [docs/dev/](docs/dev/README.md).

## Show that it works

Say how you found the problem, how you checked the fix, and what you saw. Give the steps, your
system (macOS or Linux, and its version), the tests you ran, and anything you could not check.
"Tests pass" alone does not show that the change works.

- Run `npm run check` before you ask for review. It runs the boundary checks, typecheck and tests.
- Add or change a test that fails without your fix. Test what a caller or a person can see, not the
  internals.
- For a UI change, attach before and after screenshots in light and dark, on a desktop width and a
  phone width. Add a short recording when motion or timing matters. Attach them to the pull
  request; don't commit them.
- Use the fake agent (`packages/fake-agent`) for tests and screenshots. Run a real model only when
  the change needs one, and say which.

## Follow the hard rules

`npm run check` enforces most of these. AGENTS.md has the full list.

- Never edit anything under `vendor/`. T3 Code stays unmodified.
- Only `packages/t3-adapter` imports `@t3tools/*`.
- A new dependency must already be in `vendor/t3code/pnpm-lock.yaml`, at that version.
- Text a person reads says "OpenBots", never "T3".
- Never commit tokens, pairing links, or names, logins and hosts from your own setup.

The private-word scan in `npm run check` looks for a list of private terms in
`~/opne-bots-dev/config/private-words.txt`. Without that file it prints `SKIPPED` and passes. Add
the file with your own logins and host names to have the scan check for them.

The scan also reads the commits your branch adds (those `origin/main` doesn't have): their author
and committer address must be your GitHub noreply address (`…@users.noreply.github.com`, from
[your email settings](https://github.com/settings/emails)), and with a list, names and messages are
checked for your terms too. Set it with `git config user.email` before you commit.

## Write the commits

Use small commits with [Conventional Commit](https://www.conventionalcommits.org/) titles, such as
`fix(bot-web): …`, `feat(bot-kit): …` or `docs: …`. Open your pull request from a branch on your
fork.
