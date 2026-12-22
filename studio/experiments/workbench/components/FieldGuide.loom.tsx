import { VStack, HStack, Text, Spacer, Image } from "@loom/primitives"

export const loom = { id: "cmp_field_guide", version: "1.0.0" } as const

export interface FieldGuideProps {
  desert: boolean
  credits: boolean
}

export function FieldGuide({ desert, credits }: FieldGuideProps) {
  return (
    <VStack width="fill" background="paper" clip>
      <HStack padding={4} align="center">
        <Text typography="label" color="ink">Field Office</Text>
        <Spacer />
        <Text typography="caption" color="ink">Independent field guides</Text>
      </HStack>
      {desert ? <Image src="/photos/dunes.jpg" width="fill" height={220} resizeMode="cover" label="Wind-shaped dunes" /> : null}
      <VStack padding={5} gap={2}>
        <Text typography="caption" color="ink">{desert ? "FIELD GUIDE   /   002" : "FIELD GUIDE   /   001"}</Text>
        <Text typography="cover" color="ink">{desert ? "Desert forms" : "Alpine notes"}</Text>
      </VStack>
      {desert ? null : <Image src="/photos/ridge.jpg" width="fill" height={196} resizeMode="cover" label="Alpine ridgeline" />}
      <HStack background="moss" padding={4} align="center">
        <Text typography="label" color="white">{desert ? "A study in sand and light" : "A walk above the treeline"}</Text>
      </HStack>
      {credits ? <HStack padding={4}><Text typography="caption" color="ink">Photography   /   Field Office archive</Text></HStack> : null}
    </VStack>
  )
}
