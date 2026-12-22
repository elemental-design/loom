import { Text, Button } from "@loom/primitives"

export interface TestButtonProps {
  text?: string
  onPress?: () => void
}

export const loom = { id: "cmp_test_button", version: "1.0.0" } as const

export function TestButton({ text = "Text", onPress }: TestButtonProps = {}) {
  return (
    <Button width={202} height={67} background={"slate"} cornerRadius={"md"} label={text} onPress={onPress} align="center" justify="center">
      <Text typography={"title"} color={"theaterRaised"}>{text}</Text>
    </Button>
  )
}
