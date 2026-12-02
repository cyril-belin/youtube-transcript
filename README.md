# YouTube Transcript

A free, open-source Chrome extension for macOS that extracts full YouTube video transcripts with **`yt-dlp`**, removes duplicate rolling lines and unnecessary timestamps, translates them into French (or 12+ other languages) without any paid APIs, and downloads a clean Markdown (`.md`) file.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-brightgreen.svg)](extension/manifest.json)
[![Zero Paid APIs](https://img.shields.io/badge/APIs-100%25%20Free-rose.svg)](PRIVACY.md)

---

## Screenshots

| Ready (Light Mode) | Live Progress (Dark Mode) | Completed Download |
| :---: | :---: | :---: |
| ![Ready state in light mode](docs/screenshots/popup-ready-light.png) | ![Live translation progress in dark mode](docs/screenshots/popup-progress-dark.png) | ![Completed Markdown download](docs/screenshots/popup-complete-light.png) |

---

## Features

- **One-click toolbar extraction** — Detects standard YouTube videos, Shorts, live streams, and `youtu.be` links automatically.
- **Powered by `yt-dlp`** — Reliably retrieves manual subtitles or auto-generated captions via Chrome Native Messaging.
- **Clean Markdown output** — Includes video title, channel name, original URL, language, and readable paragraph-formatted text with all timestamps, inline tags, and duplicate rolling lines removed.
- **Language selector** — Defaults to **Français (French)** with 12+ languages plus **Original (No translation)**.
- **Built for 5+ hour videos** — Separate extraction and translation stages, immediate local preservation of the original transcript, adaptive rate limiting, exponential backoff, multi-provider failover, persistent per-chunk checkpoints, and automatic resume.
- **Never discards your transcript** — Even if translation is interrupted or temporarily rate-limited, the extracted original transcript is safely preserved and downloadable immediately.
- **100% free & private** — No paid APIs, no subscriptions, no accounts, no ads, no tracking, and zero npm dependencies.

---

## Quick Start (macOS)

### 1. Install Prerequisites

```bash
brew install node yt-dlp
```

### 2. Download & Install the Native Helper

Download **`youtube-transcript-v1.0.0-macos.zip`** from the [Latest Release](https://github.com/cyril-belin/youtube-transcript/releases/latest), unzip it, and run:

```bash
chmod +x install.sh
./install.sh
```

### 3. Load the Extension in Google Chrome

1. Open `chrome://extensions` in Google Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension/` folder.
4. Pin **YouTube Transcript** to your toolbar, open any YouTube video, and click the icon.

See [docs/INSTALL.md](docs/INSTALL.md) for full installation, developer (`--in-place`), and uninstallation (`./uninstall.sh`) instructions.

---

## Example Markdown Output

```markdown
# Dario Amodei: Anthropic CEO on Claude, AGI & the Future of AI & Humanity | Lex Fridman Podcast #452

- **Channel:** Lex Fridman
- **Original URL:** https://www.youtube.com/watch?v=ugvHCXCOmm4
- **Language:** Français (translated from en)

---

Si on extrapole les courbes qu'on a eu jusqu'à présent...
```

---

## Architecture

```text
Chrome Extension (MV3)                 Local Native Messaging Host (Node.js)
┌────────────────────────┐             ┌────────────────────────────────────┐
│ popup.html / popup.js  │             │ host.js (strict URL/lang guard)    │
│ background.js (SW)     │◄── stdio ──►│  ├─ Stage 1: transcript.js (yt-dlp)│
│  • Job state & badge   │   (≤250KB   │  ├─ store.js (original + checkpts) │
│  • chrome.downloads    │   chunks)   │  ├─ Stage 2: translator.js         │
└────────────────────────┘             │  │   (backoff + multi-provider)    │
                                       │  └─ markdown.js                    │
                                       └────────────────────────────────────┘
```

---

## Documentation

- [Installation & Uninstallation Guide](docs/INSTALL.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Security Audit & Dependency Licenses](docs/SECURITY.md)
- [Privacy Policy](PRIVACY.md)
- [MIT License](LICENSE)

---

## License

Released under the [MIT License](LICENSE).
