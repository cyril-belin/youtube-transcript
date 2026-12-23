'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const YT_DLP_CANDIDATES = [
  '/opt/homebrew/bin/yt-dlp',
  '/usr/local/bin/yt-dlp',
  path.join(os.homedir(), '.local/bin/yt-dlp'),
  'yt-dlp',
];

function findYtDlp() {
  for (const candidate of YT_DLP_CANDIDATES) {
    if (candidate === 'yt-dlp') {
      return candidate;
    }
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // continue
    }
  }
  return 'yt-dlp';
}

function buildExecEnv() {
  const extraPaths = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(os.homedir(), '.local/bin'),
    '/usr/bin',
    '/bin',
  ];
  const currentPath = process.env.PATH || '';
  const merged = [...new Set([...extraPaths, ...currentPath.split(':').filter(Boolean)])].join(':');
  return { ...process.env, PATH: merged };
}

function runYtDlp(args, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const bin = findYtDlp();
    const child = spawn(bin, args, {
      env: buildExecEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      reject(new Error('Cancelled by user'));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err.code === 'ENOENT') {
        reject(new Error('yt-dlp is not installed or not found in PATH. Install it with: brew install yt-dlp'));
      } else {
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const cleanErr = stderr.trim().split('\n').slice(-4).join(' ');
        reject(new Error(cleanErr || `yt-dlp exited with code ${code}`));
      }
    });
  });
}

function normalizeLangCode(code) {
  if (!code || typeof code !== 'string') return '';
  return code.toLowerCase().replace(/-orig$/, '').split(/[-_]/)[0];
}

function pickSubtitleTrack(info, targetLang) {
  const subtitles = info.subtitles || {};
  const autoCaptions = info.automatic_captions || {};
  const videoLang = normalizeLangCode(info.language);
  const targetBase = normalizeLangCode(targetLang);

  const manualKeys = Object.keys(subtitles).filter((k) => k !== 'live_chat');
  const autoKeys = Object.keys(autoCaptions).filter((k) => k !== 'live_chat');

  const findMatch = (keys, base) => {
    if (!base) return null;
    return (
      keys.find((k) => k.toLowerCase() === `${base}-orig`) ||
      keys.find((k) => k.toLowerCase() === base) ||
      keys.find((k) => normalizeLangCode(k) === base) ||
      null
    );
  };

  // 1. Prefer official manual subtitle in the target language (if translating to a specific language)
  if (targetBase && targetBase !== 'original') {
    const manualTarget = findMatch(manualKeys, targetBase);
    if (manualTarget) {
      return {
        key: manualTarget,
        isAuto: false,
        sourceLang: normalizeLangCode(manualTarget),
        alreadyInTargetLang: true,
      };
    }
  }

  // 2. Prefer official manual subtitle in the video's original language
  if (videoLang) {
    const manualVideo = findMatch(manualKeys, videoLang);
    if (manualVideo) {
      return {
        key: manualVideo,
        isAuto: false,
        sourceLang: normalizeLangCode(manualVideo),
        alreadyInTargetLang: targetBase === normalizeLangCode(manualVideo),
      };
    }
  }

  // 3. Prefer official English manual subtitle, or first manual subtitle
  const manualEn = findMatch(manualKeys, 'en');
  if (manualEn) {
    return {
      key: manualEn,
      isAuto: false,
      sourceLang: 'en',
      alreadyInTargetLang: targetBase === 'en',
    };
  }
  if (manualKeys.length > 0) {
    const first = manualKeys[0];
    const base = normalizeLangCode(first);
    return {
      key: first,
      isAuto: false,
      sourceLang: base || first,
      alreadyInTargetLang: targetBase === base,
    };
  }

  // 4. Fallback to automatic captions: always prefer *-orig (spoken language)
  const origKey = autoKeys.find((k) => k.toLowerCase().endsWith('-orig') && normalizeLangCode(k) === videoLang)
    || autoKeys.find((k) => k.toLowerCase().endsWith('-orig'));
  if (origKey) {
    const base = normalizeLangCode(origKey);
    return {
      key: origKey,
      isAuto: true,
      sourceLang: base || origKey,
      alreadyInTargetLang: targetBase === base,
    };
  }

  // 5. Video language in auto captions
  if (videoLang) {
    const autoVideo = findMatch(autoKeys, videoLang);
    if (autoVideo) {
      const base = normalizeLangCode(autoVideo);
      return {
        key: autoVideo,
        isAuto: true,
        sourceLang: base || autoVideo,
        alreadyInTargetLang: targetBase === base,
      };
    }
  }

  // 6. English in auto captions, else first available
  const autoEn = findMatch(autoKeys, 'en');
  if (autoEn) {
    return {
      key: autoEn,
      isAuto: true,
      sourceLang: 'en',
      alreadyInTargetLang: targetBase === 'en',
    };
  }

  if (autoKeys.length > 0) {
    const first = autoKeys[0];
    const base = normalizeLangCode(first);
    return {
      key: first,
      isAuto: true,
      sourceLang: base || first,
      alreadyInTargetLang: targetBase === base,
    };
  }

  return null;
}

function decodeHtmlEntities(text) {
  const named = {
    '&nbsp;': ' ',
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&lsquo;': '\u2018',
    '&rsquo;': '\u2019',
    '&ldquo;': '\u201C',
    '&rdquo;': '\u201D',
    '&mdash;': '\u2014',
    '&ndash;': '\u2013',
    '&hellip;': '\u2026',
  };

  const decodeOnce = (value) => value
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39|apos|lsquo|rsquo|ldquo|rdquo|mdash|ndash|hellip);/gi, (m) => named[m.toLowerCase()] || m)
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
  return decodeOnce(decodeOnce(text));
}

function cleanCueLine(line) {
  let cleaned = line;
  // Strip inline WebVTT timestamps like <00:00:01.234>
  cleaned = cleaned.replace(/<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}>/g, '');
  // Strip HTML/WebVTT cue tags like <c>, </c>, <c.color>, <v Speaker>, <i>, <b>
  cleaned = cleaned.replace(/<\/?[^>]+>/g, '');
  // Decode HTML entities
  cleaned = decodeHtmlEntities(cleaned);
  // Strip zero-width characters and normalize whitespace
  cleaned = cleaned.replace(/[\u200B-\u200D\uFEFF]/g, '');
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  return cleaned;
}

function findWordOverlap(prevWords, currWords) {
  const maxOverlap = Math.min(prevWords.length, currWords.length);
  for (let len = maxOverlap; len >= 2; len--) {
    let matches = true;
    for (let i = 0; i < len; i++) {
      if (prevWords[prevWords.length - len + i].toLowerCase() !== currWords[i].toLowerCase()) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return len;
    }
  }
  return 0;
}

function parseAndCleanSubtitles(rawContent) {
  const rawLines = rawContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const extractedLines = [];
  let inHeaderBlock = false;

  for (const raw of rawLines) {
    const trimmed = raw.trim();

    if (!trimmed) {
      inHeaderBlock = false;
      continue;
    }

    // Skip WebVTT header / NOTE / STYLE / REGION blocks
    if (/^(WEBVTT|NOTE\b|STYLE\b|REGION\b)/i.test(trimmed)) {
      inHeaderBlock = true;
      continue;
    }
    if (inHeaderBlock) {
      if (/^(Kind|Language):/i.test(trimmed)) {
        continue;
      }
      // Header metadata lines before the first blank line
      continue;
    }
    if (/^(Kind|Language):/i.test(trimmed)) {
      continue;
    }

    // Skip SRT cue numbers
    if (/^\d+$/.test(trimmed)) {
      continue;
    }

    // Skip timestamp cue lines (VTT & SRT)
    if (/^\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}\s*-->\s*\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}/.test(trimmed)) {
      continue;
    }

    const cleaned = cleanCueLine(trimmed);
    if (!cleaned) continue;

    extractedLines.push(cleaned);
  }

  // Deduplicate rolling captions and overlapping fragments
  const deduped = [];
  for (const line of extractedLines) {
    if (deduped.length === 0) {
      deduped.push(line);
      continue;
    }

    const prev = deduped[deduped.length - 1];
    const prevLower = prev.toLowerCase();
    const lineLower = line.toLowerCase();

    // Exact duplicate
    if (lineLower === prevLower) {
      continue;
    }

    // Progressive prefix: current line extends previous line
    if (lineLower.startsWith(prevLower + ' ') || (lineLower.startsWith(prevLower) && line.length > prev.length)) {
      deduped[deduped.length - 1] = line;
      continue;
    }

    // Previous line already contains/ends with current line
    if (prevLower.endsWith(lineLower) || prevLower.includes(lineLower)) {
      continue;
    }

    // Check recent window (last 2 lines) for exact repeats
    if (deduped.length >= 2 && deduped[deduped.length - 2].toLowerCase() === lineLower) {
      continue;
    }

    // Check word-level suffix/prefix overlap between prev and current line
    const prevWords = prev.split(' ');
    const currWords = line.split(' ');
    const overlap = findWordOverlap(prevWords, currWords);
    if (overlap > 0) {
      const remainder = currWords.slice(overlap).join(' ').trim();
      if (remainder) {
        deduped.push(remainder);
      }
      continue;
    }

    deduped.push(line);
  }

  return formatIntoParagraphs(deduped);
}

function formatIntoParagraphs(lines) {
  if (lines.length === 0) return '';

  // Join all cleaned lines into flowing prose
  const fullText = lines.join(' ').replace(/\s+([,.;:!?])/g, '$1').replace(/\s+/g, ' ').trim();
  if (!fullText) return '';

  // Check if the transcript has sentence punctuation
  const sentenceSpans = [...fullText.matchAll(/[^.!?]+[.!?]+(?:\s*|$)/g)];
  const sentenceMatches = sentenceSpans.map((match) => match[0]);
  const punctuatedRatio = sentenceMatches
    ? sentenceMatches.join('').length / fullText.length
    : 0;

  const paragraphs = [];

  if (punctuatedRatio > 0.5 && sentenceMatches && sentenceMatches.length > 1) {
    // Group ~4 sentences or ~500 characters per paragraph
    let current = '';
    let sentenceCount = 0;

    for (const sentence of sentenceMatches) {
      const trimmed = sentence.trim();
      if (!trimmed) continue;

      if (current && (sentenceCount >= 4 || current.length + trimmed.length > 550)) {
        paragraphs.push(current.trim());
        current = trimmed;
        sentenceCount = 1;
      } else {
        current = current ? `${current} ${trimmed}` : trimmed;
        sentenceCount += 1;
      }
    }

    // Append any trailing unpunctuated tail
    const lastSentence = sentenceSpans[sentenceSpans.length - 1];
    const consumedLen = lastSentence.index + lastSentence[0].length;
    const tail = fullText.slice(consumedLen).trim();
    if (tail) {
      current = current ? `${current} ${tail}` : tail;
    }
    if (current) {
      paragraphs.push(current.trim());
    }
  } else {
    // Unpunctuated auto-captions: split cleanly on word boundaries every ~480 chars
    const words = fullText.split(' ');
    let current = '';
    for (const word of words) {
      if (current && current.length + word.length + 1 > 480) {
        paragraphs.push(current.trim());
        current = word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
    }
    if (current) {
      paragraphs.push(current.trim());
    }
  }

  return paragraphs.join('\n\n');
}

async function fetchTranscriptWithYtDlp(url, targetLang, { onProgress, signal } = {}) {
  const report = (percent, message) => {
    if (typeof onProgress === 'function') {
      onProgress({ stage: 'fetch', percent, message });
    }
  };

  report(10, 'Fetching video metadata via yt-dlp…');

  const { stdout: infoJson } = await runYtDlp(
    ['--dump-single-json', '--skip-download', '--no-playlist', '--no-warnings', '--', url],
    { signal }
  );

  let info;
  try {
    info = JSON.parse(infoJson);
  } catch {
    throw new Error('Failed to parse metadata returned by yt-dlp.');
  }

  const title = info.title || 'Untitled YouTube Video';
  const channel = info.channel || info.uploader || 'Unknown Channel';
  const canonicalUrl = info.webpage_url || url;

  const track = pickSubtitleTrack(info, targetLang);
  if (!track) {
    throw new Error('No subtitles or auto-generated captions were found for this video.');
  }

  report(30, `Downloading ${track.isAuto ? 'auto-captions' : 'subtitles'} (${track.key})…`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsyt-'));
  try {
    const outTemplate = path.join(tmpDir, 'sub.%(ext)s');
    const subFlag = track.isAuto ? '--write-auto-subs' : '--write-subs';

    await runYtDlp(
      [
        '--skip-download',
        '--no-playlist',
        '--no-warnings',
        subFlag,
        '--sub-langs',
        track.key,
        '--sub-format',
        'vtt/srt/best',
        '-o',
        outTemplate,
        '--',
        canonicalUrl,
      ],
      { signal }
    );

    const files = fs.readdirSync(tmpDir).filter((f) => /\.(vtt|srt|ttml|srv3|txt)$/i.test(f));
    if (files.length === 0) {
      throw new Error(`yt-dlp did not write a subtitle file for track "${track.key}".`);
    }

    report(48, 'Cleaning duplicates and timestamps…');
    const rawSub = fs.readFileSync(path.join(tmpDir, files[0]), 'utf8');
    const cleanedTranscript = parseAndCleanSubtitles(rawSub);

    if (!cleanedTranscript) {
      throw new Error('The downloaded transcript was empty after cleaning.');
    }

    return {
      videoId: info.id || null,
      title,
      channel,
      url: canonicalUrl,
      duration: info.duration || 0,
      sourceLang: track.sourceLang,
      trackKey: track.key,
      isAuto: track.isAuto,
      alreadyInTargetLang: track.alreadyInTargetLang,
      transcript: cleanedTranscript,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function fetchTargetLanguageFallbackTrack(url, targetLang, { onProgress, signal } = {}) {
  if (!targetLang || targetLang === 'original') return null;
  const langBase = normalizeLangCode(targetLang);
  if (!langBase) return null;

  if (typeof onProgress === 'function') {
    onProgress({
      stage: 'fallback',
      percent: 92,
      message: `Trying YouTube ${targetLang.toUpperCase()} caption fallback via yt-dlp…`,
    });
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsyt-fb-'));
  try {
    const outTemplate = path.join(tmpDir, 'sub.%(ext)s');
    await runYtDlp(
      [
        '--skip-download',
        '--no-playlist',
        '--no-warnings',
        '--write-subs',
        '--write-auto-subs',
        '--sub-langs',
        `${targetLang},${langBase}`,
        '--sub-format',
        'vtt/srt/best',
        '-o',
        outTemplate,
        '--',
        url,
      ],
      { signal }
    );

    const files = fs.readdirSync(tmpDir).filter((f) => /\.(vtt|srt|ttml|srv3|txt)$/i.test(f));
    if (files.length === 0) {
      return null;
    }

    const rawSub = fs.readFileSync(path.join(tmpDir, files[0]), 'utf8');
    const cleaned = parseAndCleanSubtitles(rawSub);
    return cleaned || null;
  } catch {
    return null;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = {
  findYtDlp,
  pickSubtitleTrack,
  parseAndCleanSubtitles,
  fetchTranscriptWithYtDlp,
  fetchTargetLanguageFallbackTrack,
};
