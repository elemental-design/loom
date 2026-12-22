import { HStack } from "@loom/primitives"
import { Button, Text, VStack } from "@loom/primitives"

export interface LibraryCardProps {
  section: string
  headline: string
  summary: string
  saved: boolean
  onSave: () => void
}

export const loom = { id: "cmp_library_card", version: "1.0.0" } as const

export function LibraryCard({ section, headline, summary, saved, onSave }: LibraryCardProps) {
  return (
    <VStack align="start" width="fill" padding="card.inset" gap="card.gap" background="surface" cornerRadius="card">
      <Text typography="story.label" color="action.fill">{section}</Text>
      <Button label={saved ? "Remove from reading list" : "Save to reading list"} onPress={onSave}
        height={"hugging"} padding="action" background="action.fill" cornerRadius="button">
        <Text lines={2} typography="story.label" color="action.label">{saved ? "Saved" : "Save for later"}</Text>
      </Button>
      <Text typography="story.title" color="textPrimary" role="header">{headline}</Text>
      <Text typography="body" color="text.muted">{summary}</Text>
    </VStack>
  )
}
