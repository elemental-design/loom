import { Artboard, renderToLiveJSON } from "react-figmaapp"
import { ThemeProvider } from "@loom/primitives/native"
import { theme } from "./generated/theme"
import { Workbench, type WorkbenchProps } from "./components/Workbench.loom"

export default function snapshot() {
  const modes = ["Canvas", "Pages", "Assets", "Preview"] as const
  const noop = () => {}
  const callbacks = { onCanvas: noop, onPages: noop, onAssets: noop, onPreview: noop, onTemplate: noop, onCredits: noop, onDevice: noop }
  return renderToLiveJSON(<ThemeProvider value={theme}>{modes.map(mode => {
    const props: WorkbenchProps = { mode, desert: mode === "Preview", phone: mode === "Preview", credits: mode === "Preview", ...callbacks }
    return <Artboard key={mode} id={mode} name={mode} style={{ width: 1152, height: 720, backgroundColor: theme.color.canvas, marginBottom: 48 }}>
      <Workbench {...props} />
    </Artboard>
  })}</ThemeProvider>, { projectId: "loom-studio-workbench", rootId: "workflows" })
}
