'use strict';

const crypto = require('crypto');
const store = require('./store');

// Larger chunks via POST dramatically reduce request volume for 5+ hour videos
const MAX_CHUNK_CHARS = 3800;
const BASE_RATE_DELAY_MS = 650;
const MAX_RATE_DELAY_MS = 5000;
const REQUEST_TIMEOUT_MS = 25000;

function defaultSleep(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Cancelled by user'));
    };
    if (signal?.aborted) {
      reject(new Error('Cancelled by user'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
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
  };
  return text
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39|apos);/gi, (m) => named[m.toLowerCase()] || m)
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function splitLongParagraph(paragraph, maxLen) {
  if (paragraph.length <= maxLen) return [paragraph];

  const chunks = [];
  const sentences = paragraph.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [paragraph];
  let current = '';

  for (const sentence of sentences) {
    const part = sentence.trim();
    if (!part) continue;

    if (part.length > maxLen) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      const words = part.split(/\s+/);
      let wordBuf = '';
      for (const word of words) {
        if (wordBuf && wordBuf.length + word.length + 1 > maxLen) {
          chunks.push(wordBuf.trim());
          wordBuf = word;
        } else {
          wordBuf = wordBuf ? `${wordBuf} ${word}` : word;
        }
      }
      if (wordBuf) chunks.push(wordBuf.trim());
      continue;
    }

    if (current && current.length + part.length + 1 > maxLen) {
      chunks.push(current.trim());
      current = part;
    } else {
      current = current ? `${current} ${part}` : part;
    }
  }

  if (current) chunks.push(current.trim());
  return chunks;
}

function chunkParagraphs(text, maxLen = MAX_CHUNK_CHARS) {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks = [];
  let current = [];
  let currentLen = 0;

  for (const para of paragraphs) {
    const subParts = splitLongParagraph(para, maxLen);
    for (const part of subParts) {
      const addedLen = current.length === 0 ? part.length : part.length + 2;
      if (current.length > 0 && currentLen + addedLen > maxLen) {
        chunks.push(current.join('\n\n'));
        current = [part];
        currentLen = part.length;
      } else {
        current.push(part);
        currentLen += addedLen;
      }
    }
  }

  if (current.length > 0) {
    chunks.push(current.join('\n\n'));
  }

  return chunks;
}

function createProviderError(provider, message, { status = 0, retryAfterMs = 0, retryable = true } = {}) {
  const err = new Error(`[${provider}] ${message}`);
  err.provider = provider;
  err.status = status;
  err.retryAfterMs = retryAfterMs;
  err.retryable = retryable;
  return err;
}

function parseRetryAfterMs(response) {
  const header = response?.headers?.get?.('retry-after');
  if (!header) return 0;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 120000);
  }
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs) && dateMs > Date.now()) {
    return Math.min(dateMs - Date.now(), 120000);
  }
  return 0;
}

async function fetchWithTimeout(fetchImpl, url, options, signal, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      throw new Error('Cancelled by user');
    }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (signal?.aborted) {
      throw new Error('Cancelled by user');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

function buildProviders(fetchImpl) {
  return [
    {
      name: 'google_gtx',
      maxChunkLen: 3800,
      async translate(text, sourceLang, targetLang, signal) {
        const query = new URLSearchParams({
          client: 'gtx',
          sl: sourceLang || 'auto',
          tl: targetLang,
          dt: 't',
        });
        const body = new URLSearchParams({ q: text }).toString();
        const response = await fetchWithTimeout(
          fetchImpl,
          `https://translate.googleapis.com/translate_a/single?${query.toString()}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
              'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            },
            body,
          },
          signal
        );

        if (!response.ok) {
          throw createProviderError('google_gtx', `HTTP ${response.status}`, {
            status: response.status,
            retryAfterMs: parseRetryAfterMs(response),
            retryable: response.status === 429 || response.status >= 500,
          });
        }

        const data = await response.json();
        if (!Array.isArray(data) || !Array.isArray(data[0])) {
          throw createProviderError('google_gtx', 'Unexpected response format', { retryable: true });
        }

        const out = data[0]
          .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
          .join('')
          .trim();
        if (!out) {
          throw createProviderError('google_gtx', 'Empty translation response', { retryable: true });
        }
        return out;
      },
    },
    {
      name: 'google_clients5',
      maxChunkLen: 3800,
      async translate(text, sourceLang, targetLang, signal) {
        const query = new URLSearchParams({
          client: 'dict-chrome-ex',
          sl: sourceLang || 'auto',
          tl: targetLang,
        });
        const body = new URLSearchParams({ q: text }).toString();
        const response = await fetchWithTimeout(
          fetchImpl,
          `https://clients5.google.com/translate_a/t?${query.toString()}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
              'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            },
            body,
          },
          signal
        );

        if (!response.ok) {
          throw createProviderError('google_clients5', `HTTP ${response.status}`, {
            status: response.status,
            retryAfterMs: parseRetryAfterMs(response),
            retryable: response.status === 429 || response.status >= 500,
          });
        }

        const data = await response.json();
        let out = '';
        if (Array.isArray(data)) {
          if (typeof data[0] === 'string') {
            out = data[0];
          } else if (data.every((segment) => Array.isArray(segment) && typeof segment[0] === 'string')) {
            out = data.map((segment) => segment[0]).join('');
          }
        } else if (data && Array.isArray(data.sentences)) {
          out = data.sentences.map((s) => s.trans || '').join('');
        }
        out = out.trim();
        if (!out) {
          throw createProviderError('google_clients5', 'Unexpected or empty response', { retryable: true });
        }
        return out;
      },
    },
    {
      name: 'google_mobile',
      maxChunkLen: 1600,
      async translate(text, sourceLang, targetLang, signal) {
        const subChunks = chunkParagraphs(text, 1600);
        const outputs = [];
        for (const sub of subChunks) {
          const query = new URLSearchParams({
            sl: sourceLang || 'auto',
            tl: targetLang,
            q: sub,
          });
          const response = await fetchWithTimeout(
            fetchImpl,
            `https://translate.google.com/m?${query.toString()}`,
            {
              method: 'GET',
              headers: {
                'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
              },
            },
            signal
          );
          if (!response.ok) {
            throw createProviderError('google_mobile', `HTTP ${response.status}`, {
              status: response.status,
              retryAfterMs: parseRetryAfterMs(response),
              retryable: response.status === 429 || response.status >= 500,
            });
          }
          const html = await response.text();
          const match = html.match(/<div class="result-container">([\s\S]*?)<\/div>/i);
          if (!match) {
            throw createProviderError('google_mobile', 'Result container not found in HTML', { retryable: true });
          }
          outputs.push(decodeHtmlEntities(match[1]).trim());
        }
        return outputs.join('\n\n');
      },
    },
    {
      name: 'lingva',
      maxChunkLen: 1200,
      async translate(text, sourceLang, targetLang, signal) {
        const hosts = ['https://lingva.ml', 'https://lingva.lunar.icu'];
        const subChunks = chunkParagraphs(text, 1200);
        const src = sourceLang && sourceLang !== 'auto' ? sourceLang : 'auto';
        const outputs = [];

        for (const sub of subChunks) {
          let translated = null;
          let lastErr = null;
          for (const host of hosts) {
            try {
              const url = `${host}/api/v1/${encodeURIComponent(src)}/${encodeURIComponent(targetLang)}/${encodeURIComponent(sub)}`;
              const response = await fetchWithTimeout(fetchImpl, url, { method: 'GET' }, signal, 15000);
              if (!response.ok) {
                throw createProviderError('lingva', `HTTP ${response.status}`, {
                  status: response.status,
                  retryable: response.status === 429 || response.status >= 500,
                });
              }
              const data = await response.json();
              if (data && typeof data.translation === 'string' && data.translation.trim()) {
                translated = data.translation.trim();
                break;
              }
            } catch (err) {
              if (signal?.aborted) throw new Error('Cancelled by user');
              lastErr = err;
            }
          }
          if (!translated) {
            throw lastErr || createProviderError('lingva', 'All Lingva instances failed', { retryable: true });
          }
          outputs.push(translated);
        }
        return outputs.join('\n\n');
      },
    },
    {
      name: 'mymemory',
      maxChunkLen: 450,
      async translate(text, sourceLang, targetLang, signal) {
        const subChunks = splitLongParagraph(text, 450);
        const src = sourceLang && sourceLang !== 'auto' ? sourceLang : 'en';
        const outputs = [];

        for (const sub of subChunks) {
          const params = new URLSearchParams({
            q: sub,
            langpair: `${src}|${targetLang}`,
          });
          const response = await fetchWithTimeout(
            fetchImpl,
            `https://api.mymemory.translated.net/get?${params.toString()}`,
            { method: 'GET' },
            signal,
            15000
          );
          if (!response.ok) {
            throw createProviderError('mymemory', `HTTP ${response.status}`, {
              status: response.status,
              retryAfterMs: parseRetryAfterMs(response),
              retryable: response.status === 429 || response.status >= 500,
            });
          }
          const data = await response.json();
          const translated = data?.responseData?.translatedText;
          if (!translated || /MYMEMORY WARNING/i.test(translated)) {
            throw createProviderError('mymemory', 'Quota limit or empty response', {
              status: 429,
              retryable: true,
            });
          }
          outputs.push(translated.trim());
        }
        return outputs.join(' ');
      },
    },
  ];
}

function hashText(text) {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
}

/**
 * Translates a full transcript with:
 * - Adaptive rate limiting
 * - Exponential backoff with jitter
 * - Multi-provider rotation with per-provider circuit breaker cooldowns
 * - Persistent per-chunk checkpoints & automatic resume
 */
async function translateTranscript(
  text,
  {
    videoId = null,
    sourceLang = 'auto',
    targetLang = 'fr',
    targetLabel = 'Français',
    onProgress,
    signal,
    storeBaseDir = store.DEFAULT_BASE_DIR,
    fetchImpl = fetch,
    sleepImpl = defaultSleep,
    baseRateDelayMs = BASE_RATE_DELAY_MS,
    maxRetriesPerChunk = 6,
    maxCooldownWaitMs = 45000,
  } = {}
) {
  if (!targetLang || targetLang === 'original') {
    return {
      transcript: text,
      resumedFromChunk: 0,
      totalChunks: 0,
      providerStats: {},
    };
  }

  const chunks = chunkParagraphs(text, MAX_CHUNK_CHARS);
  if (chunks.length === 0) {
    return {
      transcript: '',
      resumedFromChunk: 0,
      totalChunks: 0,
      providerStats: {},
    };
  }

  const textHash = hashText(text);

  // Load or initialize persistent checkpoint
  let checkpoint = videoId ? store.loadCheckpoint(videoId, targetLang, storeBaseDir) : null;
  let resumedFromChunk = 0;

  if (
    checkpoint &&
    checkpoint.textHash === textHash &&
    checkpoint.qualityVersion === 2 &&
    checkpoint.sourceLang === sourceLang &&
    checkpoint.totalChunks === chunks.length &&
    checkpoint.translatedChunks &&
    typeof checkpoint.translatedChunks === 'object'
  ) {
    resumedFromChunk = Object.keys(checkpoint.translatedChunks).length;
    if (resumedFromChunk > 0 && typeof onProgress === 'function') {
      onProgress({
        stage: 'translate',
        percent: Math.round(50 + (resumedFromChunk / chunks.length) * 44),
        message: `Resuming ${targetLabel} translation from checkpoint (${resumedFromChunk}/${chunks.length})…`,
        completedChunks: resumedFromChunk,
        totalChunks: chunks.length,
        resumed: true,
      });
    }
  } else {
    checkpoint = {
      videoId,
      textHash,
      qualityVersion: 2,
      sourceLang,
      targetLang,
      targetLabel,
      totalChunks: chunks.length,
      translatedChunks: {},
      completedCount: 0,
      providerStats: {},
      status: 'in_progress',
    };
    if (videoId) {
      store.saveCheckpoint(videoId, targetLang, checkpoint, storeBaseDir);
    }
  }

  const providers = buildProviders(fetchImpl).map((p) => ({
    ...p,
    cooldownUntil: 0,
    consecutiveFailures: 0,
  }));

  let adaptiveDelayMs = baseRateDelayMs;
  let consecutiveSuccesses = 0;
  let lastRequestAt = 0;

  const persistCheckpoint = (status = 'in_progress') => {
    checkpoint.completedCount = Object.keys(checkpoint.translatedChunks).length;
    checkpoint.status = status;
    if (videoId) {
      store.saveCheckpoint(videoId, targetLang, checkpoint, storeBaseDir);
    }
  };

  for (let i = 0; i < chunks.length; i++) {
    if (signal?.aborted) {
      persistCheckpoint('paused');
      throw new Error('Cancelled by user');
    }

    // Skip already checkpointed chunks
    if (typeof checkpoint.translatedChunks[String(i)] === 'string' && checkpoint.translatedChunks[String(i)].length > 0) {
      continue;
    }

    let translatedChunk = null;
    let lastError = null;

    for (let round = 0; round < maxRetriesPerChunk; round++) {
      if (signal?.aborted) {
        persistCheckpoint('paused');
        throw new Error('Cancelled by user');
      }

      const now = Date.now();
      const readyProviders = providers.filter((p) => p.cooldownUntil <= now);

      if (readyProviders.length === 0) {
        // All providers are cooling down: wait for the earliest cooldown to expire, then auto-resume
        const earliest = Math.min(...providers.map((p) => p.cooldownUntil));
        const waitMs = Math.min(Math.max(1000, earliest - now), maxCooldownWaitMs);
        const waitSec = Math.ceil(waitMs / 1000);

        if (typeof onProgress === 'function') {
          onProgress({
            stage: 'translate',
            percent: Math.round(50 + (Object.keys(checkpoint.translatedChunks).length / chunks.length) * 44),
            message: `Rate limited — auto-resuming chunk ${i + 1}/${chunks.length} in ${waitSec}s…`,
            completedChunks: Object.keys(checkpoint.translatedChunks).length,
            totalChunks: chunks.length,
          });
        }
        await sleepImpl(waitMs, signal);
        continue;
      }

      for (const provider of readyProviders) {
        if (signal?.aborted) {
          persistCheckpoint('paused');
          throw new Error('Cancelled by user');
        }

        // Enforce adaptive rate limit spacing + small jitter
        const elapsed = Date.now() - lastRequestAt;
        const jitter = Math.floor(Math.random() * Math.min(250, Math.max(50, adaptiveDelayMs * 0.25)));
        const targetWait = adaptiveDelayMs + jitter - elapsed;
        if (lastRequestAt > 0 && targetWait > 0) {
          await sleepImpl(targetWait, signal);
        }

        const doneCount = Object.keys(checkpoint.translatedChunks).length;
        if (typeof onProgress === 'function') {
          onProgress({
            stage: 'translate',
            percent: Math.round(50 + (doneCount / chunks.length) * 44),
            message: `Translating to ${targetLabel} (${doneCount + 1}/${chunks.length})…`,
            completedChunks: doneCount,
            totalChunks: chunks.length,
            provider: provider.name,
          });
        }

        lastRequestAt = Date.now();
        try {
          const result = await provider.translate(chunks[i], sourceLang, targetLang, signal);
          if (typeof result !== 'string' || !result.trim()) {
            throw createProviderError(provider.name, 'Empty translation response', { retryable: true });
          }
          if (chunks[i].length >= 200 && result.trim().length < chunks[i].length * 0.25) {
            throw createProviderError(provider.name, 'Translation appears truncated', { retryable: true });
          }
          translatedChunk = result;
          provider.consecutiveFailures = 0;
          provider.cooldownUntil = 0;

          checkpoint.providerStats[provider.name] = (checkpoint.providerStats[provider.name] || 0) + 1;

          // Gradually relax adaptive delay after steady successes
          consecutiveSuccesses += 1;
          if (consecutiveSuccesses >= 5 && adaptiveDelayMs > baseRateDelayMs) {
            adaptiveDelayMs = Math.max(baseRateDelayMs, Math.round(adaptiveDelayMs * 0.85));
            consecutiveSuccesses = 0;
          }
          break;
        } catch (err) {
          if (signal?.aborted || err.message === 'Cancelled by user') {
            persistCheckpoint('paused');
            throw new Error('Cancelled by user');
          }

          lastError = err;
          consecutiveSuccesses = 0;
          provider.consecutiveFailures += 1;

          // Exponential backoff with jitter for this provider's cooldown
          const expBackoff = Math.min(
            maxCooldownWaitMs,
            (err.status === 429 ? 4000 : 1500) * Math.pow(2, provider.consecutiveFailures - 1)
          );
          const backoffJitter = Math.floor(Math.random() * 1000);
          const cooldownMs = Math.max(err.retryAfterMs || 0, expBackoff + backoffJitter);
          provider.cooldownUntil = Date.now() + cooldownMs;

          // Slow down global request pacing when any 429 occurs
          if (err.status === 429) {
            adaptiveDelayMs = Math.min(MAX_RATE_DELAY_MS, Math.round(adaptiveDelayMs * 1.6));
          }
        }
      }

      if (translatedChunk !== null) {
        break;
      }

      // Brief exponential backoff before next retry round if all ready providers failed
      const roundWait = Math.min(maxCooldownWaitMs, 1500 * Math.pow(2, round) + Math.floor(Math.random() * 600));
      if (round < maxRetriesPerChunk - 1) {
        const waitSec = Math.ceil(roundWait / 1000);
        if (typeof onProgress === 'function') {
          onProgress({
            stage: 'translate',
            percent: Math.round(50 + (Object.keys(checkpoint.translatedChunks).length / chunks.length) * 44),
            message: `Temporary translation error — retrying chunk ${i + 1}/${chunks.length} in ${waitSec}s…`,
            completedChunks: Object.keys(checkpoint.translatedChunks).length,
            totalChunks: chunks.length,
          });
        }
        await sleepImpl(roundWait, signal);
      }
    }

    if (translatedChunk === null) {
      persistCheckpoint('paused');
      const err = new Error(
        `Translation paused at chunk ${i + 1}/${chunks.length}: ${lastError?.message || 'All providers rate-limited'}`
      );
      err.code = 'TRANSLATION_PAUSED';
      err.completedChunks = Object.keys(checkpoint.translatedChunks).length;
      err.totalChunks = chunks.length;
      throw err;
    }

    // Persist checkpoint atomically after every single chunk
    checkpoint.translatedChunks[String(i)] = translatedChunk;
    persistCheckpoint('in_progress');
  }

  persistCheckpoint('complete');

  const assembled = chunks.map((_, idx) => checkpoint.translatedChunks[String(idx)]).join('\n\n');
  return {
    transcript: assembled,
    resumedFromChunk,
    totalChunks: chunks.length,
    providerStats: checkpoint.providerStats,
  };
}

module.exports = {
  MAX_CHUNK_CHARS,
  chunkParagraphs,
  translateTranscript,
};
