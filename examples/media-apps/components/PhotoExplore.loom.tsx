import { VStack, HStack, Text, Image, Icon, Divider } from "@loom/primitives"
import { PhotoTile } from "./PhotoTile.loom"

export interface PhotoExploreProps {
  heading: string
  collections: { name: string; cover: string }[]
  left: {
    id: string
    title: string
    author: string
    photo: string
    caption: string
    tall: boolean
    place: string
    collection: string
  }[]
  right: {
    id: string
    title: string
    author: string
    photo: string
    caption: string
    tall: boolean
    place: string
    collection: string
  }[]
}

export const loom = { id: "cmp_photo_explore", version: "1.0.0", kind: "screen" } as const

export function PhotoExplore({ heading, collections, left, right }: PhotoExploreProps) {
  return (
    <VStack width="fill" background="surface" padding={4} gap={4}>
      <HStack align="center" gap={2}>
        <VStack width={36} height={36} align="center" justify="center" background="marker" cornerRadius="md">
          <Icon name="aperture" size={24} />
        </VStack>
        <Text typography="headline">Contact Sheet</Text>
      </HStack>
      <Divider />
      <Text role="header" typography="display">
        {heading}
      </Text>
      <HStack gap={4}>
        {collections.map((c) => (
          <VStack key={c.name} align="center" gap={1}>
            <Image src={c.cover} label={c.name} width={48} height={48} cornerRadius="full" />
            <Text typography="caption">{c.name}</Text>
          </VStack>
        ))}
      </HStack>
      <HStack width="fill" align="start" gap={3}>
        <VStack width="fill" gap={4}>
          {left.map((p) => (
            <PhotoTile
              key={p.id}
              title={p.title}
              author={p.author}
              photo={p.photo}
              caption={p.caption}
              tall={p.tall}
            />
          ))}
        </VStack>
        <VStack width="fill" gap={4}>
          {right.map((p) => (
            <PhotoTile
              key={p.id}
              title={p.title}
              author={p.author}
              photo={p.photo}
              caption={p.caption}
              tall={p.tall}
            />
          ))}
        </VStack>
      </HStack>
    </VStack>
  )
}
