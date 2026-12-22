import { VStack, HStack, Text, Image, Button, Spacer } from "@loom/primitives"

export interface FilmCardProps {
  title: string
  channel: string
  poster: string
  duration: string
  queueLabel?: string
  onWatch?: () => void
  onQueue?: () => void
}

export const loom = { id: "cmp_film_card", version: "1.0.0" } as const

export function FilmCard({
  title,
  channel,
  poster,
  duration,
  queueLabel = "Watch later",
  onWatch,
  onQueue,
}: FilmCardProps) {
  return (
    <VStack background="theaterRaised" width="fill" cornerRadius="md" clip>
      <Button direction="vertical" label={title} onPress={onWatch} width="fill">
        <Image src={poster} label={title} width="fill" height={156} resizeMode="cover" />
      </Button>
      <VStack padding={3} gap={2}>
        <Text typography="headline" color="onTheater">
          {title}
        </Text>
        <HStack align="center" gap={2}>
          <Text typography="caption" color="slate">
            {channel}
          </Text>
          <Spacer />
          <Text typography="caption" color="signal">
            {duration}
          </Text>
        </HStack>
        <HStack gap={2}>
          <Button onPress={onWatch} padding={2} background="signal" cornerRadius="sm">
            <Text typography="caption" color="theater">
              Play film
            </Text>
          </Button>
          <Button onPress={onQueue} padding={2} background="theater" cornerRadius="sm">
            <Text typography="caption" color="onTheater">
              {queueLabel}
            </Text>
          </Button>
        </HStack>
      </VStack>
    </VStack>
  )
}
