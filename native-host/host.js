#!/usr/bin/env node
'use strict';

const {
  fetchTranscriptWithYtDlp,
  fetchTargetLanguageFallbackTrack,
  findYtDlp,
} = require('./transcript');
const { translateTranscript } = require('./translator');
const { buildMarkdown, sanitizeFilename } = require('./markdown');
const store = require('./store');

let activeAbortController = null;

const MAX_NATIVE_CHUNK_BYTES = 250000;
const ALLOWED_LANG_RE = /^(?:original|[a-z]{2,3}(?:-[A-Za-z]{2,4})?)$/;

function validateYouTubeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 512) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname === '/watch') {
        const v = parsed.searchParams.get('v');
        if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) {
          return `https://www.youtube.com/watch?v=${v}`;
        }
      }
      const match = parsed.pathname.match(/^\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]{11})/);
      if (match) {
        return `https://www.youtube.com/watch?v=${match[1]}`;
      }
    }
    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) {
        return `https://www.youtube.com/watch?v=${id}`;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function sendMessage(msg) {
  const json = Buffer.from(JSON.stringify(msg), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length, 0);
  process.stdout.write(Buffer.concat([header, json]));
}

// Chrome Native Messaging caps host->extension messages at 1 MB.
// Stream large Markdown payloads safely in <=250KB chunks.
function sendPayload(kind, text) {
  if (!text) return;
  const total = Math.ceil(text.length / MAX_NATIVE_CHUNK_BYTES);
  for (let i = 0; i < total; i++) {
    sendMessage({
      type: 'payload_chunk',
      kind,
      index: i,
      total,
      data: text.slice(i * MAX_NATIVE_CHUNK_BYTES, (i + 1) * MAX_NATIVE_CHUNK_BYTES),
    });
  }
}

async function runExtractionStage({ url, targetLang, forceExtract = false, signal, onProgress }) {
  const videoId = store.extractVideoId(url);

  // Reuse immediately preserved original transcript if already extracted on disk
  if (!forceExtract && videoId) {
    const cached = store.loadExtractedTranscript(videoId);
    if (cached && cached.transcript && cached.metadata.requestedTargetLang === targetLang) {
      const meta = cached.metadata;
      if (typeof onProgress === 'function') {
        onProgress({
          stage: 'extract',
          percent: 48,
          message: 'Loaded preserved original transcript from local cache…',
        });
      }
      return {
        videoId,
        title: meta.title,
        channel: meta.channel,
        url: meta.url || url,
        duration: meta.duration || 0,
        sourceLang: meta.sourceLang,
        alreadyInTargetLang: Boolean(
          targetLang &&
          targetLang !== 'original' &&
          meta.sourceLang &&
          meta.sourceLang.toLowerCase() === targetLang.toLowerCase()
        ),
        transcript: cached.transcript,
        originalMarkdown: cached.originalMarkdown,
        originalFilename: meta.originalFilename || sanitizeFilename(meta.title, 'original'),
        originalFilePath: cached.originalMdPath,
        cached: true,
      };
    }
  }

  // Fresh extraction via yt-dlp
  const extracted = await fetchTranscriptWithYtDlp(url, targetLang, {
    signal,
    onProgress: (p) => {
      if (typeof onProgress === 'function') {
        onProgress({ ...p, stage: 'extract' });
      }
    },
  });

  const resolvedVideoId = extracted.videoId || videoId;
  const originalFilename = sanitizeFilename(extracted.title, 'original');
  const originalMarkdown = buildMarkdown({
    title: extracted.title,
    channel: extracted.channel,
    url: extracted.url,
    sourceLang: extracted.sourceLang,
    targetLang: 'original',
    targetLabel: 'Original',
    transcript: extracted.transcript,
  });

  // Immediately preserve original transcript on disk before translation begins
  const saved = store.saveExtractedTranscript(resolvedVideoId, {
    metadata: {
      title: extracted.title,
      channel: extracted.channel,
      url: extracted.url,
      duration: extracted.duration || 0,
      sourceLang: extracted.sourceLang,
      trackKey: extracted.trackKey,
      isAuto: extracted.isAuto,
      requestedTargetLang: targetLang,
    },
    transcript: extracted.transcript,
    originalMarkdown,
    originalFilename,
  });

  return {
    videoId: resolvedVideoId,
    title: extracted.title,
    channel: extracted.channel,
    url: extracted.url,
    duration: extracted.duration || 0,
    sourceLang: extracted.sourceLang,
    alreadyInTargetLang: extracted.alreadyInTargetLang,
    transcript: extracted.transcript,
    originalMarkdown,
    originalFilename,
    originalFilePath: saved.originalMdPath,
    cached: false,
  };
}

async function runTranslationStage(extracted, { targetLang, targetLabel, signal, onProgress }) {
  const shouldTranslate =
    targetLang &&
    targetLang !== 'original' &&
    !extracted.alreadyInTargetLang;

  if (!shouldTranslate) {
    if (typeof onProgress === 'function') {
      onProgress({
        stage: 'translate',
        percent: 94,
        message:
          targetLang === 'original'
            ? 'Keeping original language transcript…'
            : `Transcript already in ${targetLabel}…`,
      });
    }
    return {
      transcript: extracted.transcript,
      usedFallback: null,
      resumedFromChunk: 0,
      totalChunks: 0,
      providerStats: {},
    };
  }

  try {
    const translated = await translateTranscript(extracted.transcript, {
      videoId: extracted.videoId,
      sourceLang: extracted.sourceLang || 'auto',
      targetLang,
      targetLabel,
      signal,
      onProgress,
    });
    return {
      ...translated,
      usedFallback: null,
    };
  } catch (err) {
    if (signal?.aborted || err.message === 'Cancelled by user') {
      throw err;
    }

    // Reliable fallback: try YouTube's server-side translated caption track via yt-dlp
    const fallbackTranscript = await fetchTargetLanguageFallbackTrack(
      extracted.url,
      targetLang,
      { signal, onProgress }
    );

    if (fallbackTranscript) {
      return {
        transcript: fallbackTranscript,
        usedFallback: 'youtube_captions',
        resumedFromChunk: 0,
        totalChunks: 0,
        providerStats: { youtube_captions: 1 },
      };
    }

    // Re-throw with original transcript guaranteed preserved on disk
    throw err;
  }
}

async function handleMessage(message) {
  if (!message || typeof message !== 'object') return;

  if (message.type === 'ping') {
    sendMessage({
      type: 'pong',
      ytDlpPath: findYtDlp(),
      nodeVersion: process.version,
    });
    return;
  }

  if (message.type === 'cancel') {
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    sendMessage({ type: 'cancelled' });
    return;
  }

  if (message.type === 'extract') {
    const { url: rawUrl, targetLang = 'fr', targetLabel = 'Français', forceExtract = false } = message;

    const url = validateYouTubeUrl(rawUrl);
    if (!url) {
      sendMessage({ type: 'error', error: 'Invalid or unsupported YouTube video URL.' });
      return;
    }

    if (typeof targetLang !== 'string' || !ALLOWED_LANG_RE.test(targetLang)) {
      sendMessage({ type: 'error', error: 'Invalid target language code.' });
      return;
    }

    const safeTargetLabel = typeof targetLabel === 'string' ? targetLabel.slice(0, 64) : targetLang;

    if (activeAbortController) {
      activeAbortController.abort();
    }
    const controller = new AbortController();
    activeAbortController = controller;

    let extracted = null;

    try {
      // Stage 1: Extraction & immediate preservation
      extracted = await runExtractionStage({
        url,
        targetLang,
        forceExtract,
        signal: controller.signal,
        onProgress: (progress) => sendMessage({ type: 'progress', ...progress }),
      });

      sendPayload('original', extracted.originalMarkdown);
      sendMessage({
        type: 'extracted',
        videoId: extracted.videoId,
        title: extracted.title,
        channel: extracted.channel,
        url: extracted.url,
        sourceLang: extracted.sourceLang,
        originalFilename: extracted.originalFilename,
        originalFilePath: extracted.originalFilePath,
        cached: extracted.cached,
      });

      // Stage 2: Resumable Translation with rate limiting, backoff & fallback
      const translation = await runTranslationStage(extracted, {
        targetLang,
        targetLabel: safeTargetLabel,
        signal: controller.signal,
        onProgress: (progress) => sendMessage({ type: 'progress', ...progress }),
      });

      sendMessage({
        type: 'progress',
        stage: 'markdown',
        percent: 97,
        message: 'Generating clean Markdown file…',
      });

      const markdown = buildMarkdown({
        title: extracted.title,
        channel: extracted.channel,
        url: extracted.url,
        sourceLang: extracted.sourceLang,
        targetLang,
        targetLabel: safeTargetLabel,
        transcript: translation.transcript,
      });

      const filename = sanitizeFilename(extracted.title, targetLang);
      store.saveFinalTranslation(extracted.videoId, targetLang, { filename, markdown });

      const wordCount = translation.transcript.split(/\s+/).filter(Boolean).length;

      sendPayload('translated', markdown);
      sendMessage({
        type: 'complete',
        videoId: extracted.videoId,
        title: extracted.title,
        channel: extracted.channel,
        url: extracted.url,
        sourceLang: extracted.sourceLang,
        targetLang,
        targetLabel: safeTargetLabel,
        filename,
        wordCount,
        originalFilename: extracted.originalFilename,
        originalFilePath: extracted.originalFilePath,
        usedFallback: translation.usedFallback,
        resumedFromChunk: translation.resumedFromChunk,
        totalChunks: translation.totalChunks,
        providerStats: translation.providerStats,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        sendMessage({
          type: 'cancelled',
          hasOriginal: Boolean(extracted),
          originalFilename: extracted?.originalFilename || null,
          originalFilePath: extracted?.originalFilePath || null,
        });
      } else if (extracted) {
        // NEVER discard an extracted transcript if translation fails!
        sendMessage({
          type: 'translation_paused',
          error: err?.message || String(err),
          videoId: extracted.videoId,
          title: extracted.title,
          channel: extracted.channel,
          url: extracted.url,
          completedChunks: err?.completedChunks || 0,
          totalChunks: err?.totalChunks || 0,
          originalFilename: extracted.originalFilename,
          originalFilePath: extracted.originalFilePath,
        });
      } else {
        sendMessage({
          type: 'error',
          error: err?.message || String(err),
        });
      }
    } finally {
      if (activeAbortController === controller) {
        activeAbortController = null;
      }
    }
  }
}

// Chrome Native Messaging framing: 4-byte little-endian uint32 length prefix + UTF-8 JSON
let inputBuffer = Buffer.alloc(0);

process.stdin.on('data', (chunk) => {
  inputBuffer = Buffer.concat([inputBuffer, chunk]);

  while (inputBuffer.length >= 4) {
    const msgLength = inputBuffer.readUInt32LE(0);
    if (inputBuffer.length < 4 + msgLength) {
      break;
    }

    const msgBytes = inputBuffer.subarray(4, 4 + msgLength);
    inputBuffer = inputBuffer.subarray(4 + msgLength);

    try {
      const parsed = JSON.parse(msgBytes.toString('utf8'));
      handleMessage(parsed).catch((err) => {
        sendMessage({ type: 'error', error: err?.message || String(err) });
      });
    } catch (err) {
      sendMessage({ type: 'error', error: `Invalid message JSON: ${err.message}` });
    }
  }
});

process.stdin.on('end', () => {
  if (activeAbortController) {
    activeAbortController.abort();
  }
  process.exit(0);
});
