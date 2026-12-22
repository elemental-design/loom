import { VStack, HStack, Text, Icon, Divider, Spacer } from "@loom/primitives"
import { PhotoPost } from "./PhotoPost.loom"

export interface PhotoFeedProps {
  heading: string
  section?: string
  emptyMessage?: string
  posts: { id: string; title: string; author: string; place: string; photo: string; caption: string }[]
}

export const loom = { id: "cmp_photo_feed", version: "1.1.0", kind: "screen" } as const

export function PhotoFeed({ heading, section = "Journal", emptyMessage = "", posts }: PhotoFeedProps) {
  return (
    <VStack width="fill" background="surface" padding={4} gap={5}>
      <HStack width="fill" align="center" gap={2}>
        <Icon name="aperture" size={20} />
        <Text typography="headline">Contact Sheet</Text>
        <Spacer />
        <Icon name="search" size={20} />
      </HStack>
      <Divider />
      <VStack gap={1}>
        <Text typography="caption" color="textMuted">
          {section}
        </Text>
        <Text role="header" typography="display">
          {heading}
        </Text>
      </VStack>
      {posts.map((p) => (
        <PhotoPost
          key={p.id}
          title={p.title}
          author={p.author}
          place={p.place}
          photo={p.photo}
          caption={p.caption}
        />
      ))}
      {emptyMessage && (
        <Text typography="body" color="textMuted">
          {emptyMessage}
        </Text>
      )}
    </VStack>
  )
}
