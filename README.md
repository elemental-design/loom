# loom

Author UI components once in TSX using a small, SwiftUI-shaped primitive set (`HStack`, `VStack`, `ZStack`, `Spacer`, `Divider`, `Text`, `Image`, `Icon`, `Pressable`) and design tokens. A compiler then:

- generates tokens (HCT palette → CSS variables, shadcn aliases, Tailwind v4 theme),
- extracts a JSON IR from the TSX,
- emits standalone shadcn/Tailwind components with no Loom dependency.

Loom Studio is a standalone macOS visual editor for Loom source. It uses Rust/Taffy layout, a native canvas and a separate compiler process. Open the [Studio guide](studio/README.md) for build commands, drawing tools and the React, React Strict DOM, Figma, SwiftUI and Jetpack Compose outputs.

Try the [token library example](examples/token-library/) for eight themes, a shared DTCG resolver, editable token graphs, reviewed changes and a testable design brief. The [adoption guide](docs/plan/token-studio.md) explains the experimental flags, CLI, Figma exchange and current limits.

See the [Studio roadmap](docs/plan/README.md) and [implementation queue](docs/tasks/README.md) for current status.

Try [Contact Sheet and Cutroom](examples/media-apps/README.md) for editable photo and video apps with local publishing and an Unsplash image benchmark.

- Humans: start at `docs/spec/00-overview.md`, then `docs/DECISIONS.md`.
- Coding agents: start at `AGENTS.md`.
- History: `docs/archive/` (superseded notes).

SwiftUI output is available through `loom gen swiftui` and `loom gen swiftui --check`. See [SwiftUI generation](docs/swiftui.md) for configuration, the supported native subset, dark palettes, and validation.
