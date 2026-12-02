'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_BASE_DIR = path.join(os.homedir(), '.youtube-transcript', 'jobs');

function extractVideoId(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname === '/watch') {
        const v = parsed.searchParams.get('v');
        if (v) return v;
      }
      const match = parsed.pathname.match(/^\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]{6,})/);
      if (match) return match[1];
    }
    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      if (id) return id;
    }
  } catch {
    // fallback to hash
  }
  return crypto.createHash('sha1').update(String(url)).digest('hex').slice(0, 12);
}

function atomicWriteFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function atomicWriteJson(filePath, data) {
  atomicWriteFile(filePath, JSON.stringify(data, null, 2));
}

function readJsonIfExists(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function getJobDir(videoId, baseDir = DEFAULT_BASE_DIR) {
  const safeId = String(videoId || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(baseDir, safeId);
}

function saveExtractedTranscript(videoId, { metadata, transcript, originalMarkdown, originalFilename }, baseDir = DEFAULT_BASE_DIR) {
  const dir = getJobDir(videoId, baseDir);
  fs.mkdirSync(dir, { recursive: true });

  const originalTxtPath = path.join(dir, 'original.txt');
  const originalMdPath = path.join(dir, 'original.md');
  const metadataPath = path.join(dir, 'metadata.json');

  atomicWriteFile(originalTxtPath, transcript);
  atomicWriteFile(originalMdPath, originalMarkdown);

  const storedMeta = {
    ...metadata,
    videoId,
    originalFilename,
    originalTxtPath,
    originalMdPath,
    charCount: transcript.length,
    wordCount: transcript.split(/\s+/).filter(Boolean).length,
    extractedAt: new Date().toISOString(),
  };
  atomicWriteJson(metadataPath, storedMeta);

  return {
    jobDir: dir,
    metadata: storedMeta,
    originalTxtPath,
    originalMdPath,
  };
}

function loadExtractedTranscript(videoId, baseDir = DEFAULT_BASE_DIR) {
  const dir = getJobDir(videoId, baseDir);
  const metadata = readJsonIfExists(path.join(dir, 'metadata.json'));
  const originalTxtPath = path.join(dir, 'original.txt');
  const originalMdPath = path.join(dir, 'original.md');

  if (!metadata || !fs.existsSync(originalTxtPath)) {
    return null;
  }

  const transcript = fs.readFileSync(originalTxtPath, 'utf8');
  if (!transcript.trim()) return null;

  const originalMarkdown = fs.existsSync(originalMdPath)
    ? fs.readFileSync(originalMdPath, 'utf8')
    : '';

  return {
    jobDir: dir,
    metadata,
    transcript,
    originalMarkdown,
    originalTxtPath,
    originalMdPath,
  };
}

function getCheckpointPath(videoId, targetLang, baseDir = DEFAULT_BASE_DIR) {
  const safeLang = String(targetLang || 'fr').replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
  return path.join(getJobDir(videoId, baseDir), `checkpoint-${safeLang}.json`);
}

function loadCheckpoint(videoId, targetLang, baseDir = DEFAULT_BASE_DIR) {
  return readJsonIfExists(getCheckpointPath(videoId, targetLang, baseDir));
}

function saveCheckpoint(videoId, targetLang, checkpoint, baseDir = DEFAULT_BASE_DIR) {
  const filePath = getCheckpointPath(videoId, targetLang, baseDir);
  atomicWriteJson(filePath, {
    ...checkpoint,
    updatedAt: new Date().toISOString(),
  });
  return filePath;
}

function saveFinalTranslation(videoId, targetLang, { filename, markdown }, baseDir = DEFAULT_BASE_DIR) {
  const safeLang = String(targetLang || 'fr').replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
  const outPath = path.join(getJobDir(videoId, baseDir), `translated-${safeLang}.md`);
  atomicWriteFile(outPath, markdown);
  return { outPath, filename };
}

module.exports = {
  DEFAULT_BASE_DIR,
  extractVideoId,
  getJobDir,
  saveExtractedTranscript,
  loadExtractedTranscript,
  getCheckpointPath,
  loadCheckpoint,
  saveCheckpoint,
  saveFinalTranslation,
};
