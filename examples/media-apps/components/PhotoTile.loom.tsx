import { Button, Image, Text, VStack } from "@loom/primitives"

export interface PhotoTileProps {
  title: string
  author: string
  photo: string
  caption: string
  tall: boolean
  onOpen?: () => void
}

export const loom = { id: "cmp_photo_tile", version: "1.0.0" } as const

export function PhotoTile({ title, author, photo, caption, tall, onOpen }: PhotoTileProps) {
  return (
    <Button direction="vertical" width="fill" label={title} onPress={onOpen} gap={2}>
      <Image
        src={photo}
        label={caption}
        width="fill"
        height={tall ? 236 : 148}
        resizeMode="cover"
        cornerRadius="md"
      />
      <VStack align="start" gap={1}>
        <Text typography="headline" lines={1}>
          {title}
        </Text>
        <Text typography="caption" color="textMuted" lines={1}>
          {author}
        </Text>
      </VStack>
    </Button>
  )
}
