import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: { name: "web", exclude: ["**/node_modules/**", "**/*.figma.test.tsx"] },
      },
      {
        extends: true,
        resolve: { conditions: ["figma"] },
        ssr: { resolve: { conditions: ["figma"] } },
        test: { name: "figma", include: ["**/*.figma.test.tsx"] },
      },
    ],
  },
})
