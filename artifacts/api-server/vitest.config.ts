import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    globalSetup: ["./src/test/global-setup.ts"],
    setupFiles: ["./src/test/setup-env.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallel: false,
    pool: "forks",
    poolOptions: {
      forks: {
        singleFork: true,
      },
    },
    resolveSnapshotPath: (testPath, snapExtension) =>
      testPath + snapExtension,
  },
  resolve: {
    conditions: ["workspace"],
  },
});
