#!/bin/bash
set -euo pipefail

# YouTube Transcript — macOS Native Host Installer
# Copies the native messaging host to ~/Library/Application Support/YouTubeTranscript/
# and registers it with Google Chrome (and Chromium-based browsers if present).

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
HOST_NAME="com.youtubetranscript.host"
EXTENSION_ID="klageaeeaabodfkeblnbcnmmkggfgped"
INSTALL_ROOT="$HOME/Library/Application Support/YouTubeTranscript"
NATIVE_SRC="$PROJECT_DIR/native-host"
IN_PLACE=false

for arg in "$@"; do
  case "$arg" in
    --in-place)
      IN_PLACE=true
      ;;
    -h|--help)
      echo "Usage: ./install.sh [--in-place]"
      echo ""
      echo "Options:"
      echo "  --in-place   Register the native host directly from this directory instead of"
      echo "               copying it to ~/Library/Application Support/YouTubeTranscript/"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

echo "==> Installing YouTube Transcript native messaging host (macOS)"

# 1. Verify prerequisites
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 18) is required but was not found." >&2
  echo "Install it with Homebrew:  brew install node" >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "Error: Node.js 18 or newer is required (found $(node -v))." >&2
  exit 1
fi

if ! command -v yt-dlp >/dev/null 2>&1; then
  echo "Warning: yt-dlp was not found in PATH."
  if command -v brew >/dev/null 2>&1; then
    echo "Install it with Homebrew:  brew install yt-dlp"
  else
    echo "Install yt-dlp from: https://github.com/yt-dlp/yt-dlp"
  fi
fi

# 2. Place native host files
if [ "$IN_PLACE" = true ]; then
  TARGET_NATIVE_DIR="$NATIVE_SRC"
else
  TARGET_NATIVE_DIR="$INSTALL_ROOT/native-host"
  mkdir -p "$TARGET_NATIVE_DIR"
  cp "$NATIVE_SRC/host.js" \
     "$NATIVE_SRC/transcript.js" \
     "$NATIVE_SRC/translator.js" \
     "$NATIVE_SRC/markdown.js" \
     "$NATIVE_SRC/store.js" \
     "$NATIVE_SRC/run-host.sh" \
     "$TARGET_NATIVE_DIR/"
fi

HOST_SCRIPT="$TARGET_NATIVE_DIR/run-host.sh"
chmod +x "$HOST_SCRIPT" "$TARGET_NATIVE_DIR/host.js"

# 3. Register Native Messaging Host manifest for Chrome (and optional Chromium browsers)
write_manifest() {
  local target_dir="$1"
  mkdir -p "$target_dir"
  cat > "$target_dir/$HOST_NAME.json" <<EOF
{
  "name": "$HOST_NAME",
  "description": "YouTube Transcript native helper powered by yt-dlp",
  "path": "$HOST_SCRIPT",
  "type": "stdio",
  "allowed_origins": [
    "chrome-extension://$EXTENSION_ID/"
  ]
}
EOF
  echo "  ✓ Registered manifest: $target_dir/$HOST_NAME.json"
}

# Always register for Google Chrome
write_manifest "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"

# Also register for other installed Chromium-based browsers if their profile folder exists
OPTIONAL_BROWSERS=(
  "$HOME/Library/Application Support/Google/Chrome Beta"
  "$HOME/Library/Application Support/Google/Chrome Canary"
  "$HOME/Library/Application Support/Chromium"
  "$HOME/Library/Application Support/BraveSoftware/Brave-Browser"
  "$HOME/Library/Application Support/Arc/User Data"
)

for browser_dir in "${OPTIONAL_BROWSERS[@]}"; do
  if [ -d "$browser_dir" ]; then
    write_manifest "$browser_dir/NativeMessagingHosts"
  fi
done

echo ""
echo "Installation complete!"
echo "  Native host path: $HOST_SCRIPT"
echo ""
echo "Next steps in Google Chrome:"
echo "  1. Open chrome://extensions"
echo "  2. Enable 'Developer mode' (top right)"
echo "  3. Click 'Load unpacked' and select: $PROJECT_DIR/extension"
echo "  4. Pin 'YouTube Transcript' to your toolbar and open any YouTube video."
