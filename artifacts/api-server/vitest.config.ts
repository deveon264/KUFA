import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 30000,
    hookTimeout: 30000,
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
