import { defineConfig } from "vite"

export default defineConfig({
  build: { outDir: "dist/apps", rolldownOptions: { input: ["index.html", "cutroom.html"] } },
})
