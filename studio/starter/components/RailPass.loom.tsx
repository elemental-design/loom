import { VStack, HStack, Text, Spacer, Divider } from "@loom/primitives"

export interface RailPassProps {
  origin: string
  destination: string
  departure: string
  seat: string
}

export const loom = { id: "cmp_rail_pass", version: "1.0.0" } as const

export function RailPass({ origin, destination, departure, seat }: RailPassProps) {
  return (
    <VStack width={360} background="surface" cornerRadius="lg" clip>
      <HStack padding={4} align="center" background="accent">
        <Text typography="headline" color="onAccent">Fieldwork Rail</Text>
        <Spacer />
        <Text typography="caption2" color="onAccent">BOARDING PASS</Text>
      </HStack>
      <VStack padding={6} gap={4} align="start">
        <Text typography="caption" color="textMuted">PACIFIC COAST LINE</Text>
        <HStack gap={4} align="center">
          <Text typography="display" color="textPrimary">{origin}</Text>
          <Text typography="title" color="textMuted">→</Text>
          <Text typography="display" color="textPrimary">{destination}</Text>
        </HStack>
        <Divider color="separator" />
        <HStack gap={8} align="start">
          <VStack gap={1}><Text typography="caption2" color="textMuted">DEPARTURE</Text><Text typography="headline" color="textPrimary">{departure}</Text></VStack>
          <VStack gap={1}><Text typography="caption2" color="textMuted">SEAT</Text><Text typography="headline" color="textPrimary">{seat}</Text></VStack>
        </HStack>
      </VStack>
      <HStack background="accentSoft" padding={3} align="center">
        <Text typography="caption" color="textPrimary">First class</Text>
        <Spacer />
        <Text typography="caption2" color="textPrimary">FW  /  084</Text>
      </HStack>
    </VStack>
  )
}
