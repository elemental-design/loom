import { HStack, Text, Button, Spacer } from "@loom/primitives"

export interface JournalBarProps {
  title: string
  destination: string
  onOpen: () => void
}

export const loom = { id: "cmp_journal_bar", version: "1.0.0" } as const

export function JournalBar({ title, destination, onOpen }: JournalBarProps) {
  return (
    <HStack width="fill" align="center" padding={4} background="surface">
      <Text typography="title" role="header">{title}</Text>
      <Spacer />
      <Button label={destination} onPress={onOpen} height={44} padding={3} background="marker" cornerRadius="full">
        <Text typography="headline" color="onMarker">{destination}</Text>
      </Button>
    </HStack>
  )
}
