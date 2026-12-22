import { VStack, HStack, Text, Image, Icon, Divider } from "@loom/primitives"

export interface PhotoSearchProps {
  query: string
  group: string
  rows: { id: string; photo: string; title: string; detail: string }[]
  message?: string
}

export const loom = { id: "cmp_photo_search", version: "1.0.0", kind: "screen" } as const

export function PhotoSearch({ query, group, rows, message = "" }: PhotoSearchProps) {
  return (
    <VStack width="fill" padding={5} gap={5} background="surface">
      <Text role="header" typography="display">
        Search
      </Text>
      <HStack align="center" padding={3} gap={2} background="accentSoft" cornerRadius="md">
        <Icon name="search" size={20} />
        <Text typography="body">{query}</Text>
      </HStack>
      <Text typography="headline">{group}</Text>
      {rows.map((r) => (
        <HStack key={r.id} align="center" gap={3}>
          <Image src={r.photo} label={r.title} width={72} height={64} cornerRadius="sm" />
          <VStack width="fill" gap={1}>
            <Text typography="headline">{r.title}</Text>
            <Text typography="caption" color="textMuted">
              {r.detail}
            </Text>
          </VStack>
          <Icon name="arrow-up-right" size={16} />
        </HStack>
      ))}
      {message && (
        <Text typography="body" color="textMuted">
          {message}
        </Text>
      )}
      <Divider />
    </VStack>
  )
}
