import { VStack, Text } from "@loom/primitives"
import { RailPass } from "./RailPass.loom"

export interface TripScreenProps {
  title: string
  origin: string
  destination: string
  departure: string
  seat: string
}

export const loom = { id: "cmp_trip_screen", version: "1.0.0", kind: "screen" } as const

export function TripScreen({ title, origin, destination, departure, seat }: TripScreenProps) {
  return (
    <VStack width="fill" height="fill" background="surfaceRaised" align="center" gap={6} padding={3} clip>
      <Text typography="title" color="textPrimary">{title}</Text>
      <RailPass origin={origin} destination={destination} departure={departure} seat={seat} />
    </VStack>
  )
}
