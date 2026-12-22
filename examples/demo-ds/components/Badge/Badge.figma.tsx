import { Page, renderToJSON } from "react-figmaapp"
import { ThemeProvider, type Theme } from "@loom/primitives/native"
import { Badge } from "./Badge.loom"

export const figma = (theme: Theme) =>
  renderToJSON(
    <ThemeProvider value={theme}>
      <Page name="Badge"><Badge count={1} /></Page>
    </ThemeProvider>,
    { name: "Badge", autoLayout: true },
  )
