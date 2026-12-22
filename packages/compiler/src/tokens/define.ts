export interface ColorRole {
  from: string
  tone: number
  comment: string
  hex?: never
}

export interface LibraryColor {
  hex: string
  comment: string
  from?: never
  tone?: never
}

export interface TypographyDef {
  size: number
  line: number
  weight: number
  fontFamily?: string
  letterSpacing?: number
}

export interface RuntimeTheme {
  context: Record<string, string>
  colors: Record<string, string>
  spacing: Record<string, number>
  radius: Record<string, number>
  typography: Record<string, TypographyDef>
}

export interface TokensDef {
  libraryFile?: string
  variants?: Record<string, RuntimeTheme>
  darkAppearance?: Record<string, string>
  themes?: Record<string, { colors: Record<string, Pick<ColorRole, "from" | "tone">> }>
  collections?: Record<string, string[]>
  seeds: Record<string, string>
  colors: Record<string, ColorRole | LibraryColor>
  contrast: Array<[string, string, number]>
  spacing: Record<string, number>
  radius: Record<string, number>
  typography: Record<string, TypographyDef>
}

export function defineTokens(def: TokensDef): TokensDef {
  return def
}

export function withColorTheme(def: TokensDef, name: string): TokensDef {
  const colors = { ...def.colors }
  for (const [role, override] of Object.entries(def.themes![name]!.colors)) {
    colors[role] = { comment: def.colors[role]!.comment, ...override }
  }
  return { ...def, colors }
}
