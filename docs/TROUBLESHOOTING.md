# Troubleshooting Guide

## "Native host disconnected: Specified native messaging host not found"

This means Google Chrome could not locate `com.youtubetranscript.host.json` or the Extension ID does not match.

1. Re-run `./install.sh` from the repository or extracted release directory.
2. Verify the manifest exists:
   ```bash
   cat "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.youtubetranscript.host.json"
   ```
3. Confirm the `path` inside the JSON file exists and is executable:
   ```bash
   ls -la "$HOME/Library/Application Support/YouTubeTranscript/native-host/run-host.sh"
   ```
4. Confirm in `chrome://extensions` that the extension ID is `klageaeeaabodfkeblnbcnmmkggfgped` (it is deterministic via the public `key` in `extension/manifest.json`).

---

## "yt-dlp is not installed or not found in PATH"

Install or update `yt-dlp` via Homebrew:

```bash
brew install yt-dlp
# or update an existing installation:
brew upgrade yt-dlp
```

The native host checks `/opt/homebrew/bin/yt-dlp`, `/usr/local/bin/yt-dlp`, `~/.local/bin/yt-dlp`, and `PATH`.

---

## "Node.js (>=18) not found"

`run-host.sh` searches `PATH`, `/opt/homebrew/bin/node`, `/usr/local/bin/node`, `~/.volta/bin/node`, and `~/.nvm/versions/node/*/bin/node`.

Install Node.js with Homebrew if needed:
```bash
brew install node
```

---

## Translation paused or rate-limited on a multi-hour video

YouTube Transcript is engineered for 5+ hour videos:
- The **original transcript** is preserved immediately on disk at `~/.youtube-transcript/jobs/<videoId>/original.md` before translation begins.
- Every translated chunk is saved atomically to `~/.youtube-transcript/jobs/<videoId>/checkpoint-<lang>.json`.
- If a provider returns HTTP 429, the translator applies exponential backoff and automatically rotates across multiple free providers.
- If all providers are temporarily unreachable, click **Resume** in the popup to continue from the exact last saved chunk, or click **Save Original (.md)** to download the preserved original transcript immediately.

---

## "No subtitles or auto-generated captions were found for this video"

Some videos (e.g., music-only videos, very recently uploaded streams, or videos where the uploader disabled captions) do not expose any subtitle or auto-caption tracks on YouTube. You can verify available tracks directly with:

```bash
yt-dlp --list-subs "https://www.youtube.com/watch?v=<VIDEO_ID>"
```

---

## Verifying the Native Host Manually

You can test the local native messaging host protocol directly from Terminal:

```bash
node native-host/test-host.js
```
