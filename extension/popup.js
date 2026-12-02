'use strict';

const statusPill = document.getElementById('status-pill');
const emptyState = document.getElementById('empty-state');
const videoSection = document.getElementById('video-section');
const videoTitleEl = document.getElementById('video-title');
const videoUrlEl = document.getElementById('video-url');
const languageSelect = document.getElementById('language-select');
const extractBtn = document.getElementById('extract-btn');
const extractBtnLabel = document.getElementById('extract-btn-label');
const progressPanel = document.getElementById('progress-panel');
const progressMessage = document.getElementById('progress-message');
const progressPercent = document.getElementById('progress-percent');
const progressBar = document.getElementById('progress-bar');
const cancelBtn = document.getElementById('cancel-btn');
const successPanel = document.getElementById('success-panel');
const successFilename = document.getElementById('success-filename');
const successStats = document.getElementById('success-stats');
const copyBtn = document.getElementById('copy-btn');
const redownloadBtn = document.getElementById('redownload-btn');
const errorPanel = document.getElementById('error-panel');
const errorMessage = document.getElementById('error-message');
const errorRecoveryActions = document.getElementById('error-recovery-actions');
const resumeBtn = document.getElementById('resume-btn');
const saveOriginalBtn = document.getElementById('save-original-btn');

let activeVideo = null;
let latestMarkdown = '';

function parseYouTubeVideo(rawUrl) {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname === '/watch') {
        const id = parsed.searchParams.get('v');
        if (id) {
          return { videoId: id, url: `https://www.youtube.com/watch?v=${id}` };
        }
      }
      const shortsMatch = parsed.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{11})/);
      if (shortsMatch) {
        return { videoId: shortsMatch[1], url: `https://www.youtube.com/watch?v=${shortsMatch[1]}` };
      }
      const liveMatch = parsed.pathname.match(/^\/live\/([a-zA-Z0-9_-]{11})/);
      if (liveMatch) {
        return { videoId: liveMatch[1], url: `https://www.youtube.com/watch?v=${liveMatch[1]}` };
      }
    }

    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      if (id && id.length >= 11) {
        return { videoId: id, url: `https://www.youtube.com/watch?v=${id}` };
      }
    }
  } catch {
    return null;
  }
  return null;
}

function cleanTabTitle(title) {
  if (!title) return 'YouTube Video';
  return title
    .replace(/^\(\d+\)\s*/, '')
    .replace(/\s*-\s*YouTube$/i, '')
    .trim();
}

function getSelectedLanguageLabel() {
  const option = languageSelect.options[languageSelect.selectedIndex];
  return option ? option.textContent.replace(/\s*\(.*\)$/, '').trim() : languageSelect.value;
}

function renderJob(job) {
  if (!job) return;

  const isSameVideo = !activeVideo || !job.videoId || job.videoId === activeVideo.videoId;

  if (job.status === 'running') {
    extractBtn.disabled = true;
    languageSelect.disabled = true;
    extractBtnLabel.textContent = 'Extracting…';
    progressPanel.classList.remove('hidden');
    successPanel.classList.add('hidden');
    errorPanel.classList.add('hidden');

    const pct = Math.max(0, Math.min(100, Math.round(job.percent || 0)));
    progressMessage.textContent = job.message || 'Working…';
    progressPercent.textContent = `${pct}%`;
    progressBar.style.width = `${pct}%`;
    return;
  }

  extractBtn.disabled = false;
  languageSelect.disabled = false;
  extractBtnLabel.textContent = 'Download Transcript (.md)';
  progressPanel.classList.add('hidden');

  if (job.status === 'complete' && job.result && isSameVideo) {
    latestMarkdown = job.result.markdown || '';
    successPanel.classList.remove('hidden');
    errorPanel.classList.add('hidden');
    successFilename.textContent = job.result.filename || 'transcript.md';

    const parts = [];
    if (job.result.channel) parts.push(job.result.channel);
    if (job.result.wordCount) parts.push(`${job.result.wordCount.toLocaleString()} words`);
    if (job.result.targetLang && job.result.targetLang !== 'original') {
      const src = job.result.sourceLang ? `${job.result.sourceLang.toUpperCase()} → ` : '';
      parts.push(`${src}${job.result.targetLang.toUpperCase()}`);
    }
    successStats.textContent = parts.join(' · ');
    return;
  }

  if (job.status === 'error' && isSameVideo) {
    successPanel.classList.add('hidden');
    errorPanel.classList.remove('hidden');
    errorMessage.textContent = job.error || 'An unexpected error occurred.';
    if (job.original?.markdown) {
      errorRecoveryActions.classList.remove('hidden');
    } else {
      errorRecoveryActions.classList.add('hidden');
    }
    return;
  }

  successPanel.classList.add('hidden');
  errorPanel.classList.add('hidden');
}

async function init() {
  // Restore saved target language (defaults to French)
  const saved = await chrome.storage.local.get('targetLang');
  if (saved?.targetLang) {
    languageSelect.value = saved.targetLang;
  } else {
    languageSelect.value = 'fr';
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeVideo = parseYouTubeVideo(tab?.url);

  if (!activeVideo) {
    statusPill.textContent = 'Standby';
    statusPill.classList.remove('ready');
    emptyState.classList.remove('hidden');
    videoSection.classList.add('hidden');
    return;
  }

  statusPill.textContent = 'YouTube';
  statusPill.classList.add('ready');
  emptyState.classList.add('hidden');
  videoSection.classList.remove('hidden');

  videoTitleEl.textContent = cleanTabTitle(tab?.title);
  videoUrlEl.textContent = activeVideo.url;

  chrome.runtime.sendMessage({ type: 'getState' }, (response) => {
    if (response?.job) {
      renderJob(response.job);
    }
  });
}

languageSelect.addEventListener('change', () => {
  chrome.storage.local.set({ targetLang: languageSelect.value });
});

extractBtn.addEventListener('click', () => {
  if (!activeVideo) return;
  errorPanel.classList.add('hidden');
  successPanel.classList.add('hidden');

  chrome.runtime.sendMessage({
    type: 'start',
    url: activeVideo.url,
    videoId: activeVideo.videoId,
    targetLang: languageSelect.value,
    targetLabel: getSelectedLanguageLabel(),
  });
});

cancelBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'cancel' });
});

copyBtn.addEventListener('click', async () => {
  if (!latestMarkdown) return;
  try {
    await navigator.clipboard.writeText(latestMarkdown);
    const original = copyBtn.textContent;
    copyBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyBtn.textContent = original;
    }, 1600);
  } catch {
    copyBtn.textContent = 'Copy failed';
  }
});

redownloadBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'redownload' });
});

resumeBtn.addEventListener('click', () => {
  if (!activeVideo) return;
  errorPanel.classList.add('hidden');
  chrome.runtime.sendMessage({
    type: 'start',
    url: activeVideo.url,
    videoId: activeVideo.videoId,
    targetLang: languageSelect.value,
    targetLabel: getSelectedLanguageLabel(),
  });
});

saveOriginalBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'downloadOriginal' });
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'jobUpdate' && msg.job) {
    renderJob(msg.job);
  }
});

init();
