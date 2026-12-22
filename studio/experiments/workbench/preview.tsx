import { useState } from "react"
import { createRoot } from "react-dom/client"
import { Workbench, type WorkbenchProps } from "./components/Workbench.loom"
import flow from "./loom.flow.json"
import fixtures from "./components/Workbench.compositions.json"

function Prototype() {
  const [page, navigate] = useState(flow.entry)
  const [state, setState] = useState(flow.state)
  const block = flow.screens.find(screen => screen.id === page)!.components[0]
  const fixture = fixtures.examples.find(example => example.id === block.fixture)!
  const callbacks = Object.fromEntries(Object.entries(block.actions).map(([name, action]) => [
    name, () => {
      if ("screen" in action) navigate(action.screen)
      else {
        const key = action.key as keyof typeof state
        setState(previous => ({ ...previous, [key]: !previous[key] }))
      }
    },
  ]))
  return <Workbench {...{ ...fixture.params, ...state, ...callbacks } as WorkbenchProps} />
}

createRoot(document.getElementById("root")!).render(<Prototype />)
