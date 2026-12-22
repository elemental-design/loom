import * as F from "react-figmaapp"

import { createPrimitives } from "./create.js"

export const {
  ThemeProvider, HStack, VStack, ZStack, Spacer, Divider, Text, Image, Icon, Pressable,
} = createPrimitives(F as unknown as import("./host.js").Host)

export { VStack as View, Pressable as Button }
