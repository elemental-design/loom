# Loom components on React Native

This Expo example renders the Button, Badge, and Catalog compositions from demo-ds under its generated native theme. The gallery reads the same fixture props as the web example and resolves the Catalog placeholder from the app bundle.

From the workspace root, run the following commands to regenerate the theme and open the gallery.

```sh
pnpm --filter demo-ds exec loom tokens build
pnpm --filter demo-rn exec expo start
```

Press **i** to open an iOS simulator, or scan the QR code with a compatible Expo Go installation. To verify module resolution and produce an iOS bundle without a simulator, run

```sh
pnpm --filter demo-rn exec expo export --platform ios
```

Metro selects Loom’s `react-native` export and loads the application’s React Native and Lucide packages. The arrow in the primary Button is an SVG glyph. Hosts without a glyph library retain the sized placeholder.
