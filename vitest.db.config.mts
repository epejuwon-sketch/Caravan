import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const src = fileURLToPath(new URL("./src", import.meta.url));
const serverOnlyStub = fileURLToPath(
  new URL("./tests/stubs/server-only.ts", import.meta.url),
);

export default defineConfig({
  resolve: {
    alias: {
      "@": src,
      // `server-only` throws outside the React server condition; tests import
      // server modules directly, so the marker is stubbed.
      "server-only": serverOnlyStub,
    },
  },
  test: {
    name: "db",
    environment: "node",
    include: ["tests/db/**/*.test.ts"],
    setupFiles: ["tests/setup-db.ts"],
    // One database, sequential files: migration and constraint tests must not
    // race each other.
    pool: "forks",
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
