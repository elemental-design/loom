#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
SDKROOT="$(xcrun --sdk iphonesimulator --show-sdk-path)"
export SDKROOT
cargo build --release --locked --target aarch64-apple-ios-sim --bin loom-graph
app=target/aarch64-apple-ios-sim/release/LoomGraph.app
mkdir -p "$app"
cp target/aarch64-apple-ios-sim/release/loom-graph "$app/"
cp "${1:-web/composition.json}" "$app/composition.json"
cp ios/Info.plist "$app/"
codesign --force --sign - "$app"
echo "$app"
