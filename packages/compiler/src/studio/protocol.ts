// The same schema is available to tooling at GET /v1/schema.
const string = { type: "string" }
const number = { type: "number" }
const scalar = { type: ["string", "number", "boolean"] }
const enumeration = (...values: string[]) => ({ enum: values })
function object(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return { type: "object", properties, required }
}
function operation(op: string, properties: Record<string, unknown> = {}, optional: string[] = []) {
  return object({ op: { const: op }, ...properties }, [
    "op",
    ...Object.keys(properties).filter((k) => !optional.includes(k)),
  ])
}
const layer = { node: string }
const shape = object({
  id: { type: "string", format: "uuid" },
  kind: enumeration("Rectangle", "Ellipse", "Text"),
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string,
  stroke: string,
  strokeWidth: number,
  text: string,
  fontSize: number,
  groups: { type: "array", items: object({ id: { type: "string", format: "uuid" }, name: string }) },
}, ["id", "kind", "name", "x", "y", "width", "height", "fill", "stroke", "strokeWidth", "text", "fontSize"])
const maybeShape = { anyOf: [shape, { type: "null" }] }
const ids = { type: "array", items: string, uniqueItems: true }
const drawing = object(
  {
    changes: { type: "array", items: object({ before: maybeShape, after: maybeShape }) },
    order: object({ before: ids, after: ids }),
  },
  ["changes"],
)
const edit = {
  oneOf: [
    operation("variation", { index: number, name: string }),
    operation("argument", { index: number, key: string, value: {} }),
    operation("property", { ...layer, key: string, value: scalar }),
    operation("instance", { ...layer, component: string }),
    operation("insert", {
      ...layer,
      type: enumeration(
        "HStack",
        "VStack",
        "ZStack",
        "Spacer",
        "Divider",
        "Text",
        "Image",
        "Icon",
        "Pressable",
      ),
    }),
    operation(
      "draw",
      {
        ...layer,
        tool: enumeration("Frame", "Rectangle", "Text", "Button"),
        width: number,
        height: number,
        beforeNode: string,
      },
      ["beforeNode"],
    ),
    operation("resize", { ...layer, width: number, height: number }, ["width", "height"]),
    operation("axis", { ...layer, value: enumeration("horizontal", "vertical") }),
    operation("action", { ...layer, key: string }),
    operation("move", { ...layer, parent: string, beforeNode: string }, ["beforeNode"]),
    ...["earlier", "later", "remove"].map((op) => operation(op, layer)),
  ],
}
const tokenValues = {
  seeds: { type: "string", pattern: "^#[a-fA-F0-9]{6}$" },
  colors: object({
    from: string,
    tone: { type: "integer", minimum: 0, maximum: 100 },
    comment: { type: "string", minLength: 1 },
  }),
  spacing: { type: "number", exclusiveMinimum: 0 },
  radius: { type: "number", minimum: 0 },
  typography: object({
    size: { type: "number", exclusiveMinimum: 0 },
    line: { type: "number", exclusiveMinimum: 0 },
    weight: { type: "integer", minimum: 1, maximum: 1000 },
  }),
}
const themeName = { type: "string", pattern: "^[a-z][a-z0-9-]*$" }
const token = {
  oneOf: [
    object({ action: enumeration("create", "update"), group: { const: "themes" }, name: themeName,
      value: { type: "object", additionalProperties: { ...object({
        from: string, tone: { type: "integer", minimum: 0, maximum: 100 },
      }), additionalProperties: false } } }),
    object({ action: { const: "delete" }, group: { const: "themes" }, name: themeName }),
    object({ action: enumeration("create", "update"), group: { const: "collections" }, name: string,
      value: { type: "array", items: string, uniqueItems: true } }),
    object({ action: { const: "delete" }, group: { const: "collections" }, name: string }),
    object({ action: { const: "retarget" }, group: { const: "colors" }, name: string, roles: { type: "array", items: string, minItems: 1, uniqueItems: true } }),
    object({ action: { const: "delete" }, group: enumeration(...Object.keys(tokenValues)), name: string }),
    ...Object.entries(tokenValues).map(([group, value]) =>
      object({ action: { const: "batch" }, group: { const: group },
        updates: { type: "array", minItems: 1, items: object({ name: string, value }) } })),
    ...Object.entries(tokenValues).map(([group, value]) =>
      object({ action: enumeration("create", "update"), group: { const: group }, name: string, value }),
    ),
  ],
}
export const commandSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Loom Studio live command v1",
  ...object(
    {
      request: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,100}$" },
      revision: string,
      selected: string,
      index: number,
      ownerVersion: string,
      expectedToken: {},
    },
    ["request", "revision"],
  ),
  oneOf: [
    operation("edit", { owner: string, edit }),
    operation("token", { token }),
    operation("create", { name: string, owner: string, screen: { type: "boolean" } }, ["owner", "screen"]),
    operation("sketch", { drawing }),
    ...["undo", "redo", "sketchUndo", "sketchRedo", "save"].map((op) => operation(op)),
  ],
}
