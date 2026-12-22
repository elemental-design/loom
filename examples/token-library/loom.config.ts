export default {
  tokens: "./loom.resolver.json",
  experiments: {
    tokenStudio: {
      context: { brand: "tide", mode: "light", density: "regular" },
      rootFontSize: 16,
      primary: "action.fill",
      runtimeThemes: true,
      appearance: { axis: "mode", light: "light", dark: "dark" },
      contrast: [
        ["textPrimary", "surface", 4.5],
        ["text.muted", "surface", 4.5],
        ["action.fill", "surface", 4.5],
        ["action.label", "action.fill", 4.5],
      ],
    },
    designReview: { brief: "review/card.brief.json" },
  },
  components: "./components/**/*.loom.tsx",
  out: { generated: "./generated", ir: "./.loom", web: "./dist/web" },
  web: { cnImport: "@/lib/utils", componentDir: "components" },
  swiftui: { out: "./dist/swiftui", accessLevel: "public" },
}
