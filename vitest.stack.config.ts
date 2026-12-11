import { defineConfig } from "vitest/config"

// Boots the whole stack locally with Alchemy's test harness (dev mode).
export default defineConfig({
  test: {
    include: ["test/stack/**/*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 180_000
  }
})
