import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["vitest.unit.config.mts", "vitest.db.config.mts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.ts", "src/**/*.tsx"],
      exclude: [
        "src/**/*.d.ts",
        "src/app/**/layout.tsx",
        "src/app/**/page.tsx",
        "src/app/**/error.tsx",
        "src/app/global-error.tsx",
        "src/middleware.ts",
      ],
    },
  },
});
