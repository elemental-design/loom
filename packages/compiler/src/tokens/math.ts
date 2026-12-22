import { invalid, record } from "./paths.js"
import { finite } from "./values.js"

interface Quantity { value: number; unit?: string }

// Tokens Studio numeric expressions are data. Only arithmetic with like units,
// scalar factors and whole token references is allowed.
export function calculate(input: string, resolve: (name: string) => unknown, path: string): Quantity {
  const expression = input.trim()
  const token = /\s*(?:\{([^{}]+)\}|((?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(px|rem|ms|s|%)?|([()+\-*/]))/y
  const parts: (string | Quantity)[] = []
  const fail = (): never => invalid("Unsupported arithmetic, units or divisor in " + input, path, "LOOM023")
  while (token.lastIndex < expression.length) {
    const m = token.exec(expression)
    if (!m || parts.length > 256) fail()
    if (m![1]) {
      const v = resolve(m![1]!)
      if (finite(v)) parts.push({ value: v })
      else if (record(v) && finite(v.value) && typeof v.unit === "string")
        parts.push({ value: v.value, unit: v.unit })
      else fail()
    } else if (m![2]) parts.push({ value: Number(m![2]), unit: m![3] })
    else parts.push(m![4]!)
  }
  let index = 0
  function atom(): Quantity {
    const part = parts[index++]
    if (part === "(") {
      const inner = sum()
      if (parts[index++] !== ")") fail()
      return inner
    }
    if (part === "+" || part === "-") {
      const q = atom()
      return { value: (part === "-" ? -1 : 1) * q.value, unit: q.unit }
    }
    return part && typeof part === "object" ? part : fail()
  }
  function product() {
    let a = atom()
    while (parts[index] === "*" || parts[index] === "/") {
      const op = parts[index++]
      const b = atom()
      if (op === "*") {
        if (a.unit && b.unit) fail()
        a = { value: a.value * b.value, unit: a.unit || b.unit }
      } else {
        if (!b.value || b.unit && a.unit !== b.unit) fail()
        a = { value: a.value / b.value, unit: b.unit ? undefined : a.unit }
      }
    }
    return a
  }
  function sum() {
    let a = product()
    while (parts[index] === "+" || parts[index] === "-") {
      const op = parts[index++]
      const b = product()
      if (a.unit !== b.unit) fail()
      a = { value: op === "+" ? a.value + b.value : a.value - b.value, unit: a.unit }
    }
    return a
  }
  const answer = sum()
  if (index !== parts.length || !finite(answer.value)) fail()
  return answer
}
