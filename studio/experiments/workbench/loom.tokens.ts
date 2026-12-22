export default {
  seeds: { neutral: "#656963", green: "#456F59", gold: "#EEC660" },
  colors: {
    chrome: { from: "neutral", tone: 12, comment: "Project shell" },
    panel: { from: "neutral", tone: 18, comment: "Toolbar controls" },
    canvas: { from: "neutral", tone: 26, comment: "Board surround" },
    muted: { from: "neutral", tone: 78, comment: "Secondary labels" },
    white: { from: "neutral", tone: 98, comment: "Primary shell text" },
    paper: { from: "gold", tone: 96, comment: "Publication paper" },
    ink: { from: "green", tone: 15, comment: "Publication ink" },
    moss: { from: "green", tone: 29, comment: "Publication footer" },
    sun: { from: "gold", tone: 86, comment: "Active commands" },
  },
  contrast: [["white","chrome",4.5],["ink","paper",4.5],["ink","sun",4.5]],
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 5: 24, 6: 32 },
  radius: { sm: 5, md: 10 },
  typography: {
    body: { size: 14, line: 20, weight: 400 }, caption: { size: 12, line: 17, weight: 500 },
    label: { size: 14, line: 20, weight: 600 }, title: { size: 24, line: 30, weight: 650 },
    cover: { size: 48, line: 54, weight: 750 }
  }
}
