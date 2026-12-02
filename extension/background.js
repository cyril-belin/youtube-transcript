'use strict';

const NATIVE_HOST_NAME = 'com.youtubetranscript.host';

let nativePort = null;
let currentJob = {
  status: 'idle', // idle | running | complete | error
  url: null,
  videoId: null,
  targetLang: 'fr',
  targetLabel: 'Français',
  stage: null,
  percent: 0,
  message: '',
  result: null,
  error: null,
  updatedAt: Date.now(),
};

function persistAndBroadcast() {
  currentJob.updatedAt = Date.now();
  chrome.storage.session.set({ currentJob }).catch(() => {});
  chrome.runtime.sendMessage({ type: 'jobUpdate', job: currentJob }).catch(() => {
    // Popup might be closed; ignore
  });
}

function setBadge(text, color) {
  chrome.action.setBadgeText({ text }).catch(() => {});
  if (color) {
    chrome.action.setBadgeBackgroundColor({ color }).catch(() => {});
  }
}

function disconnectPort() {
  if (nativePort) {
    try {
      nativePort.disconnect();
    } catch {
      // ignore
    }
    nativePort = null;
  }
}

function triggerMarkdownDownload(filename, markdown) {
  const dataUrl = 'data:text/markdown;charset=utf-8,' + encodeURIComponent(markdown);
  return chrome.downloads.download({
    url: dataUrl,
    filename,
    saveAs: false,
    conflictAction: 'uniquify',
  });
}

function startExtraction({ url, videoId, targetLang, targetLabel }) {
  disconnectPort();

  currentJob = {
    status: 'running',
    url,
    videoId,
    targetLang,
    targetLabel,
    stage: 'fetch',
    percent: 5,
    message: 'Starting yt-dlp…',
    result: null,
    error: null,
    updatedAt: Date.now(),
  };
  setBadge('…', '#E11D48');
  persistAndBroadcast();

  try {
    nativePort = chrome.runtime.connectNative(NATIVE_HOST_NAME);
  } catch (err) {
    currentJob.status = 'error';
    currentJob.error = `Could not connect to native helper: ${err.message}`;
    setBadge('!', '#DC2626');
    persistAndBroadcast();
    return;
  }

  let originalChunks = [];
  let translatedChunks = [];

  nativePort.onMessage.addListener(async (msg) => {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'payload_chunk') {
      if (msg.kind === 'original') {
        if (msg.index === 0) originalChunks = [];
        originalChunks[msg.index] = msg.data || '';
      } else if (msg.kind === 'translated') {
        if (msg.index === 0) translatedChunks = [];
        translatedChunks[msg.index] = msg.data || '';
      }
      return;
    }

    if (msg.type === 'extracted') {
      // Immediately preserve the extracted original transcript in job state
      const originalMarkdown = msg.originalMarkdown || originalChunks.join('');
      currentJob.original = {
        filename: msg.originalFilename,
        markdown: originalMarkdown,
        filePath: msg.originalFilePath,
      };
      persistAndBroadcast();
      return;
    }

    if (msg.type === 'progress') {
      currentJob.stage = msg.stage || currentJob.stage;
      currentJob.percent = typeof msg.percent === 'number' ? msg.percent : currentJob.percent;
      currentJob.message = msg.message || currentJob.message;
      setBadge(`${Math.min(99, Math.round(currentJob.percent))}%`, '#E11D48');
      persistAndBroadcast();
      return;
    }

    if (msg.type === 'complete') {
      const finalMarkdown = msg.markdown || translatedChunks.join('');
      currentJob.status = 'complete';
      currentJob.stage = 'done';
      currentJob.percent = 100;
      currentJob.message = 'Markdown file downloaded';
      currentJob.result = {
        title: msg.title,
        channel: msg.channel,
        url: msg.url,
        sourceLang: msg.sourceLang,
        targetLang: msg.targetLang,
        targetLabel: msg.targetLabel,
        filename: msg.filename,
        wordCount: msg.wordCount,
        markdown: finalMarkdown,
        usedFallback: msg.usedFallback || null,
      };
      if (msg.originalMarkdown || originalChunks.length > 0) {
        currentJob.original = {
          filename: msg.originalFilename,
          markdown: msg.originalMarkdown || originalChunks.join(''),
          filePath: msg.originalFilePath,
        };
      }
      currentJob.error = null;
      setBadge('✓', '#16A34A');
      persistAndBroadcast();

      try {
        await triggerMarkdownDownload(msg.filename, finalMarkdown);
      } catch (err) {
        currentJob.error = `Transcript ready, but download failed: ${err.message}`;
        persistAndBroadcast();
      }

      setTimeout(() => {
        if (currentJob.status === 'complete') {
          setBadge('', '#16A34A');
        }
      }, 4500);

      disconnectPort();
      return;
    }

    if (msg.type === 'translation_paused') {
      currentJob.status = 'error';
      currentJob.stage = 'paused';
      currentJob.error = `${msg.error} — Original transcript was preserved and checkpoint saved.`;
      if (msg.originalMarkdown || originalChunks.length > 0) {
        currentJob.original = {
          filename: msg.originalFilename,
          markdown: msg.originalMarkdown || originalChunks.join(''),
          filePath: msg.originalFilePath,
        };
      }
      setBadge('!', '#D97706');
      persistAndBroadcast();
      disconnectPort();
      return;
    }

    if (msg.type === 'cancelled') {
      currentJob.status = 'idle';
      currentJob.percent = 0;
      currentJob.message = '';
      currentJob.error = null;
      if (msg.originalMarkdown || originalChunks.length > 0) {
        currentJob.original = {
          filename: msg.originalFilename,
          markdown: msg.originalMarkdown || originalChunks.join(''),
          filePath: msg.originalFilePath,
        };
      }
      setBadge('', '#64748B');
      persistAndBroadcast();
      disconnectPort();
      return;
    }

    if (msg.type === 'error') {
      currentJob.status = 'error';
      currentJob.error = msg.error || 'Unknown error occurred.';
      setBadge('!', '#DC2626');
      persistAndBroadcast();
      disconnectPort();
    }
  });

  nativePort.onDisconnect.addListener(() => {
    const lastErr = chrome.runtime.lastError?.message;
    nativePort = null;

    if (currentJob.status === 'running') {
      currentJob.status = 'error';
      currentJob.error = lastErr
        ? `Native host disconnected: ${lastErr}. Run install.sh to register the native helper.`
        : 'Native host closed unexpectedly.';
      setBadge('!', '#DC2626');
      persistAndBroadcast();
    }
  });

  nativePort.postMessage({
    type: 'extract',
    url,
    targetLang,
    targetLabel,
  });
}

function cancelExtraction() {
  if (nativePort) {
    try {
      nativePort.postMessage({ type: 'cancel' });
    } catch {
      // ignore
    }
  }
  disconnectPort();
  currentJob = {
    ...currentJob,
    status: 'idle',
    percent: 0,
    message: '',
    error: null,
  };
  setBadge('', '#64748B');
  persistAndBroadcast();
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (!request || typeof request !== 'object') return false;

  if (request.type === 'getState') {
    chrome.storage.session
      .get('currentJob')
      .then((stored) => {
        if (currentJob.status === 'idle' && stored?.currentJob) {
          currentJob = stored.currentJob;
        }
        sendResponse({ job: currentJob });
      })
      .catch(() => sendResponse({ job: currentJob }));
    return true;
  }

  if (request.type === 'start') {
    startExtraction(request);
    sendResponse({ ok: true });
    return false;
  }

  if (request.type === 'cancel') {
    cancelExtraction();
    sendResponse({ ok: true });
    return false;
  }

  if (request.type === 'redownload') {
    if (currentJob.result?.markdown && currentJob.result?.filename) {
      triggerMarkdownDownload(currentJob.result.filename, currentJob.result.markdown)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    sendResponse({ ok: false, error: 'No transcript available to download.' });
    return false;
  }

  if (request.type === 'downloadOriginal') {
    if (currentJob.original?.markdown && currentJob.original?.filename) {
      triggerMarkdownDownload(currentJob.original.filename, currentJob.original.markdown)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    sendResponse({ ok: false, error: 'No preserved original transcript available.' });
    return false;
  }

  return false;
});
