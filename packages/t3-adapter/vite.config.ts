import "vite-plus/test/config";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // scheduleParity.test.ts runs T3's own server Schedule.ts (apps/server is not installed here):
  // its imports resolve from this package, which has both.
  resolve: { dedupe: ["@t3tools/contracts", "effect"] },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
