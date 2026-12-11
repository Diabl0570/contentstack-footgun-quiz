import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    exclude: ["repos/**", "node_modules/**", "dist/**", "test/stack/**"],
    environment: "node"
  }
})
