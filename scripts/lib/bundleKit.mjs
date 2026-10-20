#!/usr/bin/env node
// Bundles the launcher's kits (apps/openbots/src/kit.mjs KIT_ENTRIES) for the release package:
// each entry on its own with Vite's Rolldown from T3's toolchain (vite-plus, as T3 bundles its own
// server), node built-ins external, everything else inlined, one file per kit and no shared chunks
// (connectors-mcp's cli reads its own path from import.meta.url). Run by scripts/pack.mjs in a
// child process, because the bundler's native binding needs the old-glibc shim on some hosts
// (scripts/lib/compat.mjs adds it to the environment of every process our scripts start).
//
// It also bundles `openbots connect` as one file with no dependencies (scripts/lib/connectEntry.mjs:
// the command plus T3's QR encoder), for a laptop that has only Node and ssh (connect-like-t3 §3).
//
// Usage (internal): node scripts/lib/bundleKit.mjs <out dir> [--connect <file>]
import * as fs from "node:fs";
import { builtinModules, createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const t3Root = path.join(repoRoot, "vendor", "t3code");
const outDir = path.resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("usage: node scripts/lib/bundleKit.mjs <out dir>");

const { KIT_ENTRIES, bundledKitFile } = await import(pathToFileURL(path.join(repoRoot, "apps", "openbots", "src", "kit.mjs")).href);
const vitePlus = createRequire(path.join(t3Root, "package.json")).resolve("vite-plus/package.json");
const { build } = await import(pathToFileURL(path.join(path.dirname(vitePlus), "dist", "index.js")).href);

const builtins = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)]);
const connectAt = process.argv.indexOf("--connect");
const bundles = Object.entries(KIT_ENTRIES).map(([name, source]) => ({ name, input: path.join(repoRoot, ...source.split("/")), output: bundledKitFile(name, outDir), banner: undefined }));
if (connectAt !== -1) {
  bundles.push({ name: "openbots-connect", input: path.join(repoRoot, "scripts", "lib", "connectEntry.mjs"), output: path.resolve(process.argv[connectAt + 1]), banner: "#!/usr/bin/env node" });
}
for (const { name, input, output, banner } of bundles) {
  await build({
    configFile: false,
    root: repoRoot,
    logLevel: "warn",
    // The sources carry no Vite env; a stray `import.meta.env` reads as production.
    define: { "import.meta.env.DEV": "false", "import.meta.env.PROD": "true" },
    build: {
      ssr: input,
      outDir: path.dirname(output),
      emptyOutDir: false,
      minify: false,
      sourcemap: false,
      target: "node22",
      copyPublicDir: false,
      reportCompressedSize: false,
      rollupOptions: {
        external: (id) => builtins.has(id),
        output: { format: "es", entryFileNames: path.basename(output), codeSplitting: false, ...(banner ? { banner } : {}) },
      },
    },
    ssr: { noExternal: true, target: "node" },
  });
  if (!fs.existsSync(output)) throw new Error(`the bundle for ${name} was not written (${output})`);
  process.stdout.write(`[openbots] bundled ${name} (${(fs.statSync(output).size / 1024).toFixed(0)} KB)\n`);
}
