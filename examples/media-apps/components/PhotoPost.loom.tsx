import { VStack, HStack, Text, Image, Button, Icon, Spacer } from "@loom/primitives"

export interface PhotoPostProps {
  author: string
  title?: string
  place: string
  photo: string
  caption: string
  liked?: boolean
  saved?: boolean
  likeLabel?: string
  saveLabel?: string
  onLike?: () => void
  onSave?: () => void
  onCreator?: () => void
}

export const loom = { id: "cmp_photo_post", version: "1.1.0" } as const

export function PhotoPost({
  title = "",
  author,
  place,
  photo,
  caption,
  liked = false,
  saved = false,
  likeLabel = "Like",
  saveLabel = "Save",
  onLike,
  onSave,
  onCreator,
}: PhotoPostProps) {
  return (
    <VStack width="fill" gap={2}>
      <Image src={photo} label={caption} width="fill" height={312} resizeMode="cover" cornerRadius="sm" />
      <HStack align="center" gap={1} width="fill">
        <VStack width="fill" align="start">
          <Text typography="title" lines={2}>
            {title}
          </Text>
        </VStack>
        <Button
          label={liked ? "Unlike" : likeLabel}
          onPress={onLike}
          width={44}
          height={44}
          justify="center"
          align="center"
          cornerRadius="full"
          background={liked ? "blush" : "transparent"}
        >
          <Icon name="heart" size={20} color={liked ? "coral" : "textPrimary"} />
        </Button>
        <Button
          label={saved ? "Unsave" : saveLabel}
          onPress={onSave}
          width={44}
          height={44}
          justify="center"
          align="center"
          cornerRadius="full"
          background={saved ? "marker" : "transparent"}
        >
          <Icon name={saved ? "bookmark-check" : "bookmark"} size={20} color={saved ? "onMarker" : "textPrimary"} />
        </Button>
      </HStack>
      <HStack gap={2} align="center" width="fill">
        <Button label={author} onPress={onCreator} align="center" gap={1}>
          <Text typography="caption">{author}</Text>
          <Icon name="arrow-up-right" size={12} color="textMuted" />
        </Button>
        <Spacer />
        <Text typography="caption" color="textMuted">
          {place}
        </Text>
      </HStack>
      {caption !== title && (
        <Text typography="body" color="textMuted">
          {caption}
        </Text>
      )}
    </VStack>
  )
}
