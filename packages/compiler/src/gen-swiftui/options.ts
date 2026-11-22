import { SwiftUIError } from "./common.js"

export interface SwiftUIOptions {
  /** Native dark appearances; omit to use the light palette in both appearances. */
  darkColors?: Record<string, string | { seed: string; step: string }>
  /** Expose components and tokens to importing modules. Defaults to internal. */
  accessLevel?: "internal" | "public"
  /** Use SwiftPM's resource bundle accessor. Defaults to the application bundle. */
  resourceBundle?: "main" | "module"
}

export function validateSwiftUIOptions(options: SwiftUIOptions): void {
  if (options.accessLevel !== undefined && options.accessLevel !== "internal" && options.accessLevel !== "public") {
    throw new SwiftUIError('swiftui.accessLevel must be "internal" or "public"')
  }
  if (options.resourceBundle !== undefined && options.resourceBundle !== "main" && options.resourceBundle !== "module") {
    throw new SwiftUIError('swiftui.resourceBundle must be "main" or "module"')
  }
}
