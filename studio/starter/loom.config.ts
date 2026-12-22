export default {
  tokens: "./loom.tokens.ts",
  components: "./components/**/*.loom.tsx",
  out: { generated: "./generated", ir: "./.loom", web: "./dist/web" },
  web: { cnImport: "@/lib/utils", componentDir: "components" },
  swiftui: { out: "./dist/swiftui" },
}
