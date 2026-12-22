import { createElement, type ComponentType } from "react"
import type { Host } from "./host.js"
import * as RN from "react-native"

import { createPrimitives } from "./create.js"

let NativeGlyph: Host["Icon"]
try {
  const icons: Record<string, ComponentType<{ size: number; color: string }> | undefined> = require("lucide-react-native")
  NativeGlyph = ({ name, size, color }) => {
    const key = name.split("-").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join("")
    const glyph = icons[key]
    return glyph ? createElement(glyph, { size, color }) : null
  }
} catch {
  // Metro treats require() inside try as optional when the app omits the glyph library.
}

export type * from "../types.js"
export const {
  ThemeProvider, HStack, VStack, ZStack, Spacer, Divider, Text, Image, Icon, Pressable,
} = createPrimitives({ View: RN.View, Text: RN.Text, Image: RN.Image, Pressable: RN.Pressable, Icon: NativeGlyph } as Host)

export { VStack as View, Pressable as Button }
