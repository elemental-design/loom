import type { ReactNode } from "react"
import { Image, ScrollView, StyleSheet, Text, View } from "react-native"
import { VStack } from "@loom/primitives"
import { ThemeProvider } from "@loom/primitives/native"
import { Badge } from "../demo-ds/components/Badge/Badge.loom"
import { compositions as badges } from "../demo-ds/components/Badge/Badge.compositions"
import { Button } from "../demo-ds/components/Button/Button.loom"
import { compositions as buttons } from "../demo-ds/components/Button/Button.compositions"
import { Catalog } from "../demo-ds/components/Catalog/Catalog.loom"
import { compositions as catalogs } from "../demo-ds/components/Catalog/Catalog.compositions"
import { theme } from "../demo-ds/generated/theme"

const placeholder = require("../demo-ds/public/placeholder.png")

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <View style={styles.section}>
    <Text accessibilityRole="header" style={styles.heading}>{title}</Text>
    {children}
  </View>
}

function Example({ name, children }: { name: string; children: ReactNode }) {
  return <VStack gap={2} width="fill">
    <Text style={styles.caption}>{name}</Text>
    {children}
  </VStack>
}

export default function App() {
  return (
    <ThemeProvider value={theme}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={styles.page} contentContainerStyle={styles.content}>
        <Section title="Button">
          {buttons.map(({ name, props }) => <Example key={name} name={name}><Button {...props} /></Example>)}
        </Section>
        <Section title="Badge">
          {badges.map(({ name, props }) => <Example key={name} name={name}><Badge {...props} /></Example>)}
        </Section>
        <Section title="Catalog">
          {catalogs.map(({ name, props }) => <Example key={name} name={name}>
            <Catalog {...props} items={props.items.map(item => item.image === "/placeholder.png"
              ? { ...item, image: Image.resolveAssetSource(placeholder)?.uri ?? item.image } : item)} />
          </Example>)}
        </Section>
      </ScrollView>
    </ThemeProvider>
  )
}

const styles = StyleSheet.create({
  page: { backgroundColor: theme.color.surface },
  content: { padding: theme.space[6], gap: theme.space[8] },
  section: { gap: theme.space[4] },
  heading: { color: theme.color.textPrimary, fontSize: theme.typography.title.fontSize, fontWeight: "600" },
  caption: { color: theme.color.textMuted, fontSize: theme.typography.caption.fontSize },
})
