# Security Audit & Dependency License Verification

## Security Architecture

YouTube Transcript is built with a minimal attack surface and zero third-party npm packages:

1. **Strict Input Validation (`native-host/host.js`, `native-host/transcript.js`)**
   - Video URLs are strictly validated against `youtube.com` / `m.youtube.com` / `youtu.be` with an exact 11-character YouTube video ID regex before being normalized to `https://www.youtube.com/watch?v=<id>`.
   - Target language codes are validated against an explicit allowlist regex (`/^(?:original|[a-z]{2,3}(?:-[A-Za-z]{2,4})?)$/`).
   - All `yt-dlp` subprocess calls use `child_process.spawn` with `shell: false` (no shell interpolation) and pass `--` before the URL to prevent argument injection.
   - Local storage paths sanitize `videoId` and `targetLang` against path traversal.
2. **Minimal Extension Permissions (`extension/manifest.json`)**
   - Uses Manifest V3 with strict default Content Security Policy (no inline scripts, no `eval`, no remote code).
   - Requests only `activeTab`, `downloads`, `nativeMessaging`, and `storage`. No broad host permissions (`<all_urls>`), no `tabs`, no `cookies`, no `history`.
   - Popup UI (`extension/popup.js`) renders dynamic text exclusively via `textContent` (no `innerHTML`).
3. **Origin-Pinned Native Messaging**
   - The Native Messaging Host manifest pins `allowed_origins` strictly to `chrome-extension://klageaeeaabodfkeblnbcnmmkggfgped/`.
4. **No Secrets, Telemetry, or Tracking**
   - Zero API keys, zero credentials, zero analytics, zero ads, and zero hardcoded user-specific paths anywhere in the repository.

---

## Dependency & License Verification

| Component | Bundled in Repo? | License | Compatible with MIT? |
| --- | --- | --- | --- |
| **YouTube Transcript** (`extension/`, `native-host/`) | Yes | **MIT** | Primary project license |
| **npm packages** | None (0 dependencies) | N/A | Yes |
| **Node.js** (runtime, user-installed) | No | **MIT** | Yes |
| **`yt-dlp`** (CLI tool, user-installed) | No | **The Unlicense** (Public Domain) | Yes |

All bundled code is original and released under the **MIT License**. External runtime prerequisites (`Node.js` and `yt-dlp`) are not bundled and carry permissive licenses (MIT and The Unlicense) that are fully compatible with MIT distribution.

## Reporting a Vulnerability

Please open a private security advisory or issue on the GitHub repository if you discover a security issue.
