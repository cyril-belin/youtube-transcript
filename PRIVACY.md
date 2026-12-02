# Privacy Policy — YouTube Transcript

**Effective date:** December 2026

YouTube Transcript is a free, open-source Chrome extension and local native messaging helper. It is designed to operate locally on your machine with **no accounts, no subscriptions, no advertising, no analytics, and no tracking**.

## Data Collection

YouTube Transcript **does not collect, store, sell, or transmit** any personal data, browsing history, usage telemetry, crash reports, or identifiers to the project authors or any third-party analytics service.

## How Your Data Is Processed Locally

When you click **Download Transcript (.md)** on a YouTube video:

1. **Active Tab URL:** The extension reads only the URL and title of the active YouTube tab (`activeTab` permission) when you explicitly invoke the toolbar popup.
2. **Local Extraction (`yt-dlp`):** The URL is sent over Chrome's local Native Messaging pipe to the local `native-host` process on your Mac, which invokes `yt-dlp` to fetch the video's public metadata and subtitle/caption track directly from YouTube.
3. **Local Preservation & Checkpoints:** Extracted transcripts and translation checkpoints are saved locally in `~/.youtube-transcript/jobs/<videoId>/` so long transcripts are never lost and can resume automatically after temporary network failures. You can delete this folder at any time or run `./uninstall.sh --purge-cache`.
4. **Translation Requests:** Unless you select **Original (No translation)** or the video already has official manual subtitles in your chosen language, chunks of the cleaned transcript text are sent directly from your machine to free public translation endpoints (Google Translate web endpoints, Lingva, or MyMemory) solely to translate the text. Those third-party services are governed by their own privacy policies.
5. **Markdown Download:** The resulting `.md` file is saved directly to your browser's Downloads folder via `chrome.downloads`.

## Permissions Used

| Permission | Purpose |
| --- | --- |
| `activeTab` | Read the current YouTube video URL and title only when you open the popup. |
| `downloads` | Save the generated `.md` transcript file to your Downloads folder. |
| `nativeMessaging` | Communicate with the local `com.youtubetranscript.host` helper on your Mac. |
| `storage` | Remember your selected target language and active job progress locally in Chrome. |

## Contact

Because this project is open source and collects no user data, please open an issue on the GitHub repository for any privacy questions or concerns.
