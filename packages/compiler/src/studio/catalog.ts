import type { IRComponent, IRParam } from "../ir/types.js"
import type { Component } from "./model.js"
import type { Flow } from "./flow.js"

interface Contract {
  id: string
  version: string
  name: string
  hash: string
  params: IRParam[]
}
interface Catalog {
  version: 1
  library: { name: string; version: string }
  components: Contract[]
}
function contract({ id, version, name, hash, params }: IRComponent): Contract {
  return { id, version, name, hash, params }
}

export function libraryCatalog(library: { name: string; version: string }, components: Component[]): Catalog {
  if (typeof library.name !== "string" || !library.name || typeof library.version !== "string" || !library.version)
    throw new Error("A library release needs a package name and version")
  return {
    version: 1, library: { name: library.name, version: library.version },
    components: components.map(c => contract(c.ir)).sort((a, b) => a.id < b.id ? -1 : 1),
  }
}

export function checkCatalogs(flow: Flow, components: Component[], catalogs: Catalog[]) {
  const installed = new Map<string, Contract>()
  for (const catalog of catalogs) {
    if (catalog.version !== 1 || !catalog.library?.name || !catalog.library.version ||
        !Array.isArray(catalog.components)) throw new Error("Invalid library catalog")
    for (const entry of catalog.components) {
      if (installed.has(entry.id)) throw new Error("Ambiguous library component: " + entry.id)
      installed.set(entry.id, entry)
    }
  }
  for (const [type, version] of Object.entries(flow.requires)) {
    const shipped = installed.get(type)
    const local = components.find(c => c.ir.id === type)
    if (!local || !shipped || shipped.version !== version || shipped.hash !== local.ir.hash)
      throw new Error("Client catalogs do not supply the authored component: " + type + "@" + version)
  }
}
