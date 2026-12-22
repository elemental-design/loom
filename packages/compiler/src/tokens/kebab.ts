export const kebab = (s: string): string => s.replaceAll(".", "-").replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
