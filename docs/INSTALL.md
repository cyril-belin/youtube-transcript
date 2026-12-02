# Installation & Uninstallation Guide (macOS)

## Prerequisites

YouTube Transcript requires two free, open-source tools installed on your Mac:

1. **Node.js 18 or newer**
   ```bash
   brew install node
   ```
2. **`yt-dlp`**
   ```bash
   brew install yt-dlp
   ```

Verify both are available:
```bash
node --version
yt-dlp --version
```

---

## Option 1: Install from GitHub Release (Recommended)

1. Download **`youtube-transcript-v1.0.0-macos.zip`** from the [Releases](https://github.com/cyril-belin/youtube-transcript/releases/latest) page.
2. Unzip the archive (e.g., into a folder you want to keep for the unpacked Chrome extension, such as `~/Applications/YouTubeTranscript/`).
3. Open **Terminal**, navigate into the unzipped folder, and run the installer:
   ```bash
   chmod +x install.sh
   ./install.sh
   ```
   This copies the native messaging host into `~/Library/Application Support/YouTubeTranscript/native-host/` and registers `com.youtubetranscript.host.json` for Google Chrome (and other installed Chromium-based browsers if detected).
4. Load the Chrome extension:
   - Open `chrome://extensions` in Google Chrome.
   - Enable **Developer mode** (toggle in the top-right corner).
   - Click **Load unpacked** and select the `extension/` folder inside the unzipped directory.
   - Pin **YouTube Transcript** to your Chrome toolbar.

---

## Option 2: Install from Source (Git Clone)

```bash
git clone https://github.com/cyril-belin/youtube-transcript.git
cd youtube-transcript
./install.sh
```

> **Developer tip:** Pass `./install.sh --in-place` to register `native-host/run-host.sh` directly from your working checkout instead of copying it into `~/Library/Application Support/YouTubeTranscript/`.

---

## Updating

1. Download the new release archive (or run `git pull`).
2. Re-run `./install.sh`.
3. In `chrome://extensions`, click the **Reload (↻)** icon on **YouTube Transcript**.

---

## Uninstallation

Run the included macOS uninstaller:

```bash
./uninstall.sh
```

This removes:
- Registered Native Messaging manifests (`com.youtubetranscript.host.json`) from Chrome and detected Chromium browsers.
- Installed native host files in `~/Library/Application Support/YouTubeTranscript/`.

By default, your locally preserved transcripts and checkpoints in `~/.youtube-transcript/` are kept safe. To remove them as well, run:

```bash
./uninstall.sh --purge-cache
```

Finally, open `chrome://extensions` and click **Remove** on **YouTube Transcript**.
