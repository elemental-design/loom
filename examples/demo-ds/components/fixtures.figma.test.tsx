import { describe, expect, it } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { Button } from "./Button/Button.loom"
import { Badge } from "./Badge/Badge.loom"

import { ThemeProvider } from "@loom/primitives/native"
import { renderToJSON, Page } from "react-figmaapp"

import { theme } from "../generated/theme"

describe("figma fixtures", () => {
  it.each([
    ["Badge", <Badge count={123} />],
    ["Button", <Button label="Go" />],
  ] as const)("Renders to Figma JSON %s", (name, component) => {
    const file = renderToJSON(
      <ThemeProvider value={theme}>
        <Page name={name}>{component}</Page>
      </ThemeProvider>,
      { name, autoLayout: true },
    )
    if (name === "Button") {
      expect(file.document.children[0]?.children[0]).toMatchObject({ type: "FRAME", layoutMode: "HORIZONTAL" })
    }
    const fixture = { ...file, lastModified: "<lastModified>" }
    const fixturePath = path.join(import.meta.dirname, "__fixtures__", name.toLowerCase() + ".figma.json")
    if (process.env.UPDATE_FIXTURES === "1") fs.writeFileSync(fixturePath, JSON.stringify(fixture, null, 2) + "\n")
    expect(fixture).toEqual(JSON.parse(fs.readFileSync(fixturePath, "utf8")))
  })
})
