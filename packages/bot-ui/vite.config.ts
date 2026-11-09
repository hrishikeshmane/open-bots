import "vite-plus/test/config";
import * as NodePath from "node:path";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // A jsdom test loads our sources by their real path in this repo, outside vendor/t3code.
  server: { fs: { allow: [NodePath.resolve(import.meta.dirname, "../..")] } },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
