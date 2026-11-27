import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["node_modules", "dist"],
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
    testTimeout: 60000,
    hookTimeout: 60000,
    maxWorkers: 4,
  },
});
