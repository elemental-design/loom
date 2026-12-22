export default {
  seeds: { accent: "#EAA23C", neutral: "#304B43", ink: "#183E33" },
  colors: {
    surface: { from: "accent", tone: 97, comment: "Ticket stock" },
    surfaceRaised: { from: "neutral", tone: 94, comment: "Inset" },
    textPrimary: { from: "ink", tone: 16, comment: "Dark ink" },
    textMuted: { from: "neutral", tone: 38, comment: "Secondary ink" },
    separator: { from: "neutral", tone: 78, comment: "Rule" },
    accent: { from: "ink", tone: 22, comment: "Rail green" },
    onAccent: { from: "accent", tone: 94, comment: "Light ink" },
    accentSoft: { from: "accent", tone: 78, comment: "Ticket tab" },
  },
  contrast: [["textPrimary", "surface", 4.5], ["onAccent", "accent", 4.5]],
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32 },
  radius: { sm: 4, md: 8, lg: 16, full: 999 },
  typography: {
    display: { size: 40, line: 48, weight: 700 },
    title: { size: 24, line: 30, weight: 600 },
    headline: { size: 17, line: 22, weight: 600 },
    body: { size: 16, line: 22, weight: 400 },
    caption: { size: 12, line: 16, weight: 600 },
    caption2: { size: 11, line: 14, weight: 500 },
  },
}
