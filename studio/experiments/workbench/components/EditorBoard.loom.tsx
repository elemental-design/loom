import { VStack, HStack, Text, Spacer, Button } from "@loom/primitives"
import { FieldGuide } from "./FieldGuide.loom"

export const loom = { id: "cmp_editor_board", version: "1.0.0" } as const

export interface EditorBoardProps {
  title: string
  desert: boolean
  credits: boolean
  phone: boolean
  onDevice: () => void
}

export function EditorBoard({ title, desert, credits, phone, onDevice }: EditorBoardProps) {
  return (
    <VStack width="fill" padding={5} gap={3} background="canvas">
      <HStack align="center">
        <Text typography="label" color="white">{title}</Text>
        <Spacer />
        <Button onPress={onDevice} label={phone ? "Desktop viewport" : "Phone viewport"} height={32} padding={2} background="panel" cornerRadius="sm">
          <Text typography="label" color="white">{phone ? "Phone · 300" : "Desktop · Fill"}</Text>
        </Button>
      </HStack>
      <HStack justify="center">
        <VStack width={phone ? 300 : "fill"}>
          <FieldGuide desert={desert} credits={credits} />
        </VStack>
      </HStack>
    </VStack>
  )
}
