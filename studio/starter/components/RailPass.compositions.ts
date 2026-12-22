import type { RailPassProps } from "./RailPass.loom"

export const compositions: { name: string; props: RailPassProps }[] = [
  { name: "Coast Starlight", props: { origin: "PDX", destination: "SEA", departure: "09:42", seat: "08A" } },
  { name: "Cascades", props: { origin: "SEA", destination: "VAC", departure: "14:15", seat: "12C" } },
]
