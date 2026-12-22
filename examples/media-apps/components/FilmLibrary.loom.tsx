import { VStack, Text } from "@loom/primitives"
import { FilmCard } from "./FilmCard.loom"

export interface FilmLibraryProps {
  heading: string
  films: { id: string; title: string; channel: string; poster: string; duration: string; movie: string }[]
}

export const loom = { id: "cmp_film_library", version: "1.0.0", kind: "screen" } as const

export function FilmLibrary({ heading, films }: FilmLibraryProps) {
  return (
    <VStack width="fill" background="theater" gap={4} padding={4}>
      <Text role="header" typography="display" color="onTheater">
        Cutroom
      </Text>
      <Text typography="headline" color="signal">
        {heading}
      </Text>
      {films.map((film) => (
        <FilmCard
          key={film.id}
          title={film.title}
          channel={film.channel}
          poster={film.poster}
          duration={film.duration}
        />
      ))}
    </VStack>
  )
}
