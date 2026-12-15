// Loaded with `node --import ./test/asMac.mjs bin/openbots.mjs …` (cliOutput.test.mjs): the CLI runs
// as it does on a Mac (every `platform = process.platform` default reads "darwin"), so the words a Mac
// prints are checked on Linux too. The test's stand-ins stay first on PATH, so no Mac tool runs here or
// on a Mac. On a Mac it changes nothing.
Object.defineProperty(process, "platform", { value: "darwin", configurable: true, enumerable: true });
