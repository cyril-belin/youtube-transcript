#!/bin/bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${1:-1.0.0}"
DIST_DIR="$PROJECT_DIR/dist"
STAGE_DIR="$(mktemp -d)"

cleanup() {
  rm -rf "$STAGE_DIR"
}
trap cleanup EXIT

mkdir -p "$DIST_DIR"
rm -f "$DIST_DIR"/youtube-transcript-*.zip "$DIST_DIR/SHA256SUMS.txt"

BUNDLE_NAME="youtube-transcript-v${VERSION}-macos"
BUNDLE_DIR="$STAGE_DIR/$BUNDLE_NAME"
mkdir -p "$BUNDLE_DIR/extension/icons" "$BUNDLE_DIR/native-host" "$BUNDLE_DIR/docs/screenshots"

# Copy Chrome extension
cp "$PROJECT_DIR/extension/manifest.json" \
   "$PROJECT_DIR/extension/background.js" \
   "$PROJECT_DIR/extension/popup.html" \
   "$PROJECT_DIR/extension/popup.css" \
   "$PROJECT_DIR/extension/popup.js" \
   "$BUNDLE_DIR/extension/"
cp "$PROJECT_DIR/extension/icons/"*.png "$BUNDLE_DIR/extension/icons/"

# Copy Native Messaging host
cp "$PROJECT_DIR/native-host/host.js" \
   "$PROJECT_DIR/native-host/transcript.js" \
   "$PROJECT_DIR/native-host/translator.js" \
   "$PROJECT_DIR/native-host/markdown.js" \
   "$PROJECT_DIR/native-host/store.js" \
   "$PROJECT_DIR/native-host/run-host.sh" \
   "$PROJECT_DIR/native-host/test-host.js" \
   "$BUNDLE_DIR/native-host/"
chmod +x "$BUNDLE_DIR/native-host/run-host.sh" "$BUNDLE_DIR/native-host/host.js"

# Copy scripts & docs
cp "$PROJECT_DIR/install.sh" "$PROJECT_DIR/uninstall.sh" "$BUNDLE_DIR/"
chmod +x "$BUNDLE_DIR/install.sh" "$BUNDLE_DIR/uninstall.sh"
cp "$PROJECT_DIR/README.md" "$PROJECT_DIR/LICENSE" "$PROJECT_DIR/PRIVACY.md" "$BUNDLE_DIR/"
cp "$PROJECT_DIR/docs/"*.md "$BUNDLE_DIR/docs/"
cp "$PROJECT_DIR/docs/screenshots/"*.png "$BUNDLE_DIR/docs/screenshots/"

# 1. Complete macOS bundle (extension + native host + installer/uninstaller + docs)
(cd "$STAGE_DIR" && zip -rq "$DIST_DIR/${BUNDLE_NAME}.zip" "$BUNDLE_NAME")

# 2. Standalone Chrome extension archive
(cd "$BUNDLE_DIR/extension" && zip -rq "$DIST_DIR/youtube-transcript-extension-v${VERSION}.zip" .)

# 3. SHA-256 checksums
(cd "$DIST_DIR" && shasum -a 256 "youtube-transcript-v${VERSION}-macos.zip" "youtube-transcript-extension-v${VERSION}.zip" > SHA256SUMS.txt)

echo "Packaged release artifacts in $DIST_DIR:"
ls -lh "$DIST_DIR"
cat "$DIST_DIR/SHA256SUMS.txt"
