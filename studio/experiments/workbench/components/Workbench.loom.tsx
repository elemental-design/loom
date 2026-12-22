import { VStack, HStack, Text, Spacer, Button } from "@loom/primitives"
import { EditorBoard } from "./EditorBoard.loom"

export const loom = { id: "cmp_workbench", version: "1.0.0", screen: true } as const

export interface WorkbenchProps {
  mode: "Canvas" | "Pages" | "Assets" | "Preview"
  desert: boolean
  credits: boolean
  phone: boolean
  onCanvas: () => void
  onPages: () => void
  onAssets: () => void
  onPreview: () => void
  onTemplate: () => void
  onCredits: () => void
  onDevice: () => void
}

export function Workbench({ mode, desert, credits, phone, onCanvas, onPages, onAssets, onPreview, onTemplate, onCredits, onDevice }: WorkbenchProps) {
  return (
    <VStack width="fill" background="chrome">
      <HStack padding={3} gap={2} align="center">
        <Text typography="title" color="white">Loom</Text>
        <Spacer />
        <Text typography="caption" color="muted">Field Office   /   main</Text>
        <Spacer />
        <Button onPress={onCanvas} label="Canvas" height={32} padding={2} background={mode === "Canvas" ? "sun" : "panel"} cornerRadius="sm">
          <Text typography="label" color={mode === "Canvas" ? "ink" : "white"}>Canvas</Text>
        </Button>
        <Button onPress={onPages} label="Pages" height={32} padding={2} background={mode === "Pages" ? "sun" : "panel"} cornerRadius="sm">
          <Text typography="label" color={mode === "Pages" ? "ink" : "white"}>Pages</Text>
        </Button>
        <Button onPress={onAssets} label="Assets" height={32} padding={2} background={mode === "Assets" ? "sun" : "panel"} cornerRadius="sm">
          <Text typography="label" color={mode === "Assets" ? "ink" : "white"}>Assets</Text>
        </Button>
        <Button onPress={onPreview} label="Preview" height={32} padding={2} background={mode === "Preview" ? "sun" : "panel"} cornerRadius="sm">
          <Text typography="label" color={mode === "Preview" ? "ink" : "white"}>Preview</Text>
        </Button>
      </HStack>
      {mode === "Canvas" ? <HStack width="fill" align="stretch">
        <VStack width={164} gap={3} padding={3} background="chrome">
          <Text typography="caption" color="muted">LAYERS</Text>
          <Text typography="label" color="white">Home</Text>
          <Text typography="caption" color="muted">Cover</Text>
          <Text typography="caption" color="muted">  Masthead</Text>
          <Text typography="caption" color="muted">  Lead story</Text>
          <Text typography="caption" color="muted">  Photograph</Text>
        </VStack>
        <EditorBoard title="Home    /    Lead story" desert={desert} credits={credits} phone={phone} onDevice={onDevice} />
        <VStack width={192} padding={4} gap={3} background="chrome">
          <Text typography="caption" color="muted">INSPECTOR</Text>
          <Text typography="title" color="white">Lead story</Text>
          <Text typography="caption" color="muted">VStack   /   FieldGuide</Text>
          <Text typography="caption" color="muted">LAYOUT</Text>
          <Text typography="label" color="white">Column · Fill width</Text>
          <Text typography="caption" color="muted">Padding   24</Text>
          <Text typography="caption" color="muted">CONTENT</Text>
          <Text typography="label" color="white">Guide fixture</Text>
          <Button onPress={onAssets} label="Browse assets" height={32} padding={2} background="panel" cornerRadius="sm">
            <Text typography="label" color="white">Browse assets</Text>
          </Button>
        </VStack>
      </HStack> : null}
      {mode === "Pages" ? <HStack width="fill" align="stretch">
        <VStack width={164} gap={3} padding={3} background="chrome">
          <Text typography="caption" color="muted">PAGES</Text>
          <Text typography="label" color="white">Home</Text>
          <Text typography="caption" color="muted">/</Text>
          <Text typography="caption" color="muted">DESIGN CANVASES</Text>
          <Text typography="caption" color="muted">Cover explorations</Text>
        </VStack>
        <EditorBoard title="Pages    /    Home" desert={desert} credits={credits} phone={phone} onDevice={onDevice} />
        <VStack width={192} padding={4} gap={3} background="chrome">
          <Text typography="caption" color="muted">PAGE SETTINGS</Text>
          <Text typography="title" color="white">Home</Text>
          <Text typography="caption" color="muted">Route   /</Text>
          <Text typography="caption" color="muted">Source   FieldGuide</Text>
          <Button onPress={onPreview} label="Play this page" height={32} padding={2} background="sun" cornerRadius="sm">
            <Text typography="label" color="ink">Play this page</Text>
          </Button>
        </VStack>
      </HStack> : null}
      {mode === "Assets" ? <HStack width="fill" align="stretch">
        <VStack width={164} gap={3} padding={3} background="chrome">
          <Text typography="caption" color="muted">ASSETS</Text>
          <Text typography="label" color="white">Templates</Text>
          <Text typography="caption" color="muted">{desert ? "Alpine journal" : "Desert journal"}</Text>
          <Text typography="caption" color="muted">Components</Text>
          <Text typography="caption" color="muted">Photo credit</Text>
        </VStack>
        <EditorBoard title="Home    /    Template preview" desert={desert} credits={credits} phone={phone} onDevice={onDevice} />
        <VStack width={192} padding={4} gap={3} background="chrome">
          <Text typography="caption" color="muted">TEMPLATE</Text>
          <Text typography="title" color="white">{desert ? "Alpine journal" : "Desert journal"}</Text>
          <Text typography="caption" color="muted">Replace the cover fixture on Home.</Text>
          <Button onPress={onTemplate} label={desert ? "Use alpine template" : "Use desert template"} height={32} padding={2} background="sun" cornerRadius="sm">
            <Text typography="label" color="ink">{desert ? "Use alpine template" : "Use desert template"}</Text>
          </Button>
          <Text typography="caption" color="muted">COMPONENT</Text>
          <Text typography="label" color="white">Photo credit</Text>
          <Button onPress={onCredits} label={credits ? "Remove photo credit" : "Insert photo credit"} height={32} padding={2} background="panel" cornerRadius="sm">
            <Text typography="label" color="white">{credits ? "Remove photo credit" : "Insert photo credit"}</Text>
          </Button>
        </VStack>
      </HStack> : null}
      {mode === "Preview" ? <EditorBoard title="Preview    /    Home" desert={desert} credits={credits} phone={phone} onDevice={onDevice} /> : null}
    </VStack>
  )
}
