import { defineConfig } from "vitest/config";

// One root config for the whole monorepo. Vitest 5 doesn't search parent
// directories for configs, so tests always run from here.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts"],
          exclude: ["**/*.int.test.ts", "**/node_modules/**"],
        },
      },
    ],
  },
});
