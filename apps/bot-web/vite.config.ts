import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { fileURLToPath } from "node:url";

import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import "vite-plus/test/config";
import { defineConfig, type Plugin } from "vite-plus";

// This file is reached through the overlay symlink in vendor/t3code too; always
// work from its real location in our repo.
const here = NodeFS.realpathSync(NodePath.dirname(fileURLToPath(import.meta.url)));
const repoRoot = NodePath.resolve(here, "..", "..");
const pkg = JSON.parse(NodeFS.readFileSync(NodePath.join(here, "package.json"), "utf8")) as { version: string };
const pin = JSON.parse(NodeFS.readFileSync(NodePath.join(repoRoot, "t3-pin.json"), "utf8")) as { tag: string };
// The version About and CREATED_WITH show: `npm run pack -- --version V` builds under V
// (OPEN_BOTS_WEB_VERSION, scripts/lib/webVersion.mjs), stamped in openbots-build.json.
const appVersion = process.env.OPEN_BOTS_WEB_VERSION?.trim() || pkg.version;
const port = Number(process.env.OPEN_BOTS_WEB_PORT ?? 5174);
const defaultServerUrl = process.env.OPEN_BOTS_DEFAULT_SERVER_URL ?? "http://127.0.0.1:4773";
// Where an unpaired browser asks the launcher to connect with a code (features/connection/ConnectBrowser).
const controlUrl = `http://127.0.0.1:${Number(process.env.OPEN_BOTS_CONTROL_PORT ?? 4779)}`;
// The T3 release this build expects (version-skew warning). QA can pretend another pin to
// see the skew states without touching the server: OPEN_BOTS_EXPECTED_T3_VERSION=0.0.47 npm run dev:web.
const expectedT3Version = process.env.OPEN_BOTS_EXPECTED_T3_VERSION?.trim() || pin.tag.replace(/^v/, "");

/**
 * Serves /openbots.json in dev, like the openbots launcher does in production.
 * It only *suggests* a server URL for the connect form; nothing is baked into
 * the bundle (see T3's AGENTS.md rule on baking origins).
 *
 * `vp preview` (`npm run preview:web`: the built bundle, for QA against the production build)
 * answers like a dev launcher instead: any provider allowed (a production build has no
 * `import.meta.env.DEV`), the service worker off, the build's id.
 */
function openbotsConfig(): Plugin {
  const t3Version = pin.tag.replace(/^v/, "");
  return {
    name: "openbots:config",
    configureServer(server) {
      server.middlewares.use("/openbots.json", (_request, response) => {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ defaultServerUrl, t3Version, controlUrl }));
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use("/openbots.json", (_request, response) => {
        let buildId: string | null = null;
        try {
          buildId = (JSON.parse(NodeFS.readFileSync(NodePath.join(here, "dist", "openbots-build.json"), "utf8")) as { buildId?: string }).buildId ?? null;
        } catch {
          // not built with the service worker plugin
        }
        response.setHeader("content-type", "application/json");
        response.setHeader("cache-control", "no-store");
        response.end(JSON.stringify({ defaultServerUrl, t3Version, allowAnyBotProvider: true, serviceWorker: false, buildId, controlUrl }));
      });
    },
  };
}

/** Files the service worker always precaches besides the entry's chunks (public/). */
const SHELL_STATIC = ["/index.html", "/manifest.webmanifest", "/favicon.svg", "/apple-touch-icon.png", "/icons/icon-192.png", "/icons/badge-96.png"];
/** Route chunks of the phone's screens (home roster, a Bot's chat, the details sheet), precached with their imports. */
const SHELL_ROUTES = /^assets\/(BotChatPage|bots)-[A-Za-z0-9_-]+\.js$/;

/**
 * The installable app's service worker (docs/hld/phone-loop.md §5.2): `src/sw/sw.ts` is emitted as
 * `dist/sw.js` (unhashed, at the root, so its scope is `/`), and once the bundle is complete its
 * placeholder becomes `{ buildId, precache }`: the entry chunk with everything it imports, its CSS
 * and fonts, the phone's route chunks, and the shell's static files. `buildId` (a hash of
 * index.html and that list) also goes to `openbots-build.json`, which the launcher serves in
 * /openbots.json. The worker must not import a chunk: it runs as a classic script.
 */
function openbotsServiceWorker(): Plugin {
  return {
    name: "openbots:service-worker",
    apply: "build",
    enforce: "post",
    buildStart() {
      this.emitFile({ type: "chunk", id: NodePath.join(here, "src", "sw", "sw.ts"), fileName: "sw.js" });
    },
    generateBundle(_options, bundle) {
      const worker = bundle["sw.js"];
      if (!worker || worker.type !== "chunk") return this.error("the service worker chunk is missing");
      if (worker.imports.length > 0 || worker.dynamicImports.length > 0) return this.error(`the service worker imports other chunks (${[...worker.imports, ...worker.dynamicImports].join(", ")}); it must stay self-contained`);
      const files = new Set<string>(SHELL_STATIC);
      const seen = new Set<string>();
      const add = (fileName: string) => {
        if (seen.has(fileName)) return;
        seen.add(fileName);
        const output = bundle[fileName];
        if (!output) return;
        files.add(`/${output.fileName}`);
        if (output.type !== "chunk") return;
        for (const imported of output.imports) add(imported);
        const meta = (output as { viteMetadata?: { importedCss?: Set<string>; importedAssets?: Set<string> } }).viteMetadata;
        for (const css of meta?.importedCss ?? []) files.add(`/${css}`);
        for (const imported of meta?.importedAssets ?? []) files.add(`/${imported}`);
      };
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk" && output.fileName !== "sw.js" && (output.isEntry || SHELL_ROUTES.test(output.fileName))) add(output.fileName);
        if (output.type === "asset" && (/\.woff2$/.test(output.fileName) || (/^assets\/index-[A-Za-z0-9_-]+\.css$/.test(output.fileName)))) files.add(`/${output.fileName}`);
      }
      const precache = [...files].filter((file) => !file.endsWith(".map")).toSorted();
      const html = bundle["index.html"];
      const htmlSource = html && html.type === "asset" ? String(html.source) : "";
      const buildId = NodeCrypto.createHash("sha256").update(htmlSource).update("\n").update(precache.join("\n")).digest("base64url").slice(0, 16);
      const placeholder = /(["'`])__OPENBOTS_SW_MANIFEST__\1/;
      if (!placeholder.test(worker.code)) return this.error("the service worker's manifest placeholder is missing");
      worker.code = worker.code.replace(placeholder, `(${JSON.stringify({ buildId, precache })})`);
      this.emitFile({ type: "asset", fileName: "openbots-build.json", source: `${JSON.stringify({ buildId, precache: precache.length, version: appVersion })}\n` });
    },
  };
}

export default defineConfig({
  root: here,
  plugins: [
    openbotsConfig(),
    openbotsServiceWorker(),
    react(),
    // Same React Compiler setup as T3's apps/web.
    babel({ parserOpts: { plugins: ["typescript", "jsx"] }, presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
  resolve: {
    alias: { "~": NodePath.join(here, "src") },
    dedupe: ["react", "react-dom"],
  },
  define: {
    "import.meta.env.APP_VERSION": JSON.stringify(appVersion),
    "import.meta.env.EXPECTED_T3_VERSION": JSON.stringify(expectedT3Version),
    // The avatar painter's probe (packages/bot-ui/src/avatar/player.ts), for scripts/qa/avatar-paint-real.mjs only.
    "import.meta.env.OPEN_BOTS_AVATAR_PROBE": JSON.stringify(process.env.OPEN_BOTS_AVATAR_PROBE === "1"),
  },
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    // Our sources (real paths in this repo) and T3's packages (vendor/t3code).
    fs: { allow: [repoRoot] },
    // OPEN_BOTS_VITE_WATCH=0: no file watcher (an e2e that only serves the sources once; a host
    // whose inotify instances are all taken otherwise fails with EMFILE).
    ...(process.env.OPEN_BOTS_VITE_WATCH === "0" ? { watch: null } : {}),
  },
  preview: { host: "127.0.0.1", port, strictPort: true },
  build: {
    outDir: NodePath.join(here, "dist"),
    emptyOutDir: true,
    sourcemap: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
