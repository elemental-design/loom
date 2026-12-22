import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

export default defineConfig({
  // The published color utilities contain extensionless ESM imports.
  test: { server: { deps: { inline: ["@material/material-color-utilities"] } } },
  resolve: {
    alias: { "@/lib/utils": fileURLToPath(new URL("./src/gen-web/test-cn.ts", import.meta.url)) },
  },
})
