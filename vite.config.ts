import { defineConfig } from "vite"

export default defineConfig({
  optimizeDeps: { include: ["@ui-sdk/web/agent"] },
  build: { target: "es2022" }
})
