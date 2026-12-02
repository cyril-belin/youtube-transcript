#!/bin/bash
set -euo pipefail

# YouTube Transcript — macOS Uninstaller
# Removes registered Chrome Native Messaging manifests and installed native host files.
# Preserved transcripts in ~/.youtube-transcript/ are kept unless --purge-cache is passed.

HOST_NAME="com.youtubetranscript.host"
INSTALL_ROOT="$HOME/Library/Application Support/YouTubeTranscript"
CACHE_DIR="$HOME/.youtube-transcript"
PURGE_CACHE=false

for arg in "$@"; do
  case "$arg" in
    --purge-cache)
      PURGE_CACHE=true
      ;;
    -h|--help)
      echo "Usage: ./uninstall.sh [--purge-cache]"
      echo ""
      echo "Options:"
      echo "  --purge-cache   Also delete cached transcripts and translation checkpoints"
      echo "                  stored in ~/.youtube-transcript/"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

echo "==> Uninstalling YouTube Transcript native messaging host (macOS)"

MANIFEST_DIRS=(
  "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
  "$HOME/Library/Application Support/Google/Chrome Beta/NativeMessagingHosts"
  "$HOME/Library/Application Support/Google/Chrome Canary/NativeMessagingHosts"
  "$HOME/Library/Application Support/Chromium/NativeMessagingHosts"
  "$HOME/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts"
  "$HOME/Library/Application Support/Arc/User Data/NativeMessagingHosts"
)

removed_any=false
for dir in "${MANIFEST_DIRS[@]}"; do
  manifest="$dir/$HOST_NAME.json"
  if [ -f "$manifest" ]; then
    rm -f "$manifest"
    echo "  ✓ Removed manifest: $manifest"
    removed_any=true
  fi
done

if [ -d "$INSTALL_ROOT" ]; then
  rm -rf "$INSTALL_ROOT"
  echo "  ✓ Removed installed files: $INSTALL_ROOT"
  removed_any=true
fi

if [ "$PURGE_CACHE" = true ] && [ -d "$CACHE_DIR" ]; then
  rm -rf "$CACHE_DIR"
  echo "  ✓ Purged transcript cache: $CACHE_DIR"
  removed_any=true
elif [ -d "$CACHE_DIR" ]; then
  echo "  ℹ Kept saved transcripts & checkpoints in $CACHE_DIR (pass --purge-cache to remove)"
fi

if [ "$removed_any" = false ]; then
  echo "  ℹ Nothing to remove (already uninstalled)."
fi

echo ""
echo "Uninstallation complete."
echo "To finish removing the extension, open chrome://extensions and click 'Remove' on YouTube Transcript."
