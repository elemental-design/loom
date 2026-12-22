const path = require("node:path")
const { getDefaultConfig } = require("expo/metro-config")

const config = getDefaultConfig(__dirname)
config.resolver.unstable_enablePackageExports = true
const primitives = path.resolve(__dirname, "../../packages/primitives/src") + path.sep
const appEntry = path.join(__dirname, "index.js")

config.resolver.resolveRequest = (context, name, platform) => {
  if (context.originModulePath.startsWith(primitives)) {
    // Loom ships TypeScript with NodeNext specifiers, so let Metro choose .ts or .tsx.
    if (name.startsWith(".") && name.endsWith(".js")) name = name.slice(0, -3)
    // The linked package must use the Expo app's native peers.
    if (name === "react-native" || name === "lucide-react-native") {
      context = { ...context, originModulePath: appEntry }
    }
  }
  return context.resolveRequest(context, name, platform)
}

module.exports = config
