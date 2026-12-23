'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseAndCleanSubtitles, fetchTranscriptWithYtDlp, pickSubtitleTrack } = require('./transcript');
const { translateTranscript } = require('./translator');
const { buildMarkdown, sanitizeFilename } = require('./markdown');
const store = require('./store');

async function runUnitTests() {
  // 1. VTT deduplication & timestamp stripping
  const sampleVtt = `WEBVTT
Kind: captions
Language: en

00:00:00.080 --> 00:00:02.470 align:start position:0%
 
Hello<00:00:00.560><c> everyone</c><00:00:01.120><c> welcome</c>

00:00:02.470 --> 00:00:02.480 align:start position:0%
Hello everyone welcome
 

00:00:02.480 --> 00:00:05.120 align:start position:0%
Hello everyone welcome
to<00:00:03.000><c> this</c><00:00:03.500><c> &amp;amp; demo.</c>

00:00:05.120 --> 00:00:08.000 align:start position:0%
to this &amp; demo.
It removes duplicate lines cleanly.
`;

  const cleaned = parseAndCleanSubtitles(sampleVtt);
  assert(!cleaned.includes('00:00:'), 'Should not contain timestamps');
  assert(!cleaned.includes('<c>'), 'Should not contain VTT tags');
  assert(!cleaned.includes('WEBVTT'), 'Should not contain WEBVTT header');
  assert.strictEqual(cleaned.split('Hello everyone welcome').length - 1, 1, 'Should deduplicate rolling lines');

  // Subtitle punctuation without spaces must not lose the opening sentence or repeat the tail.
  const dense = parseAndCleanSubtitles('WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nHello!World. Good day. Next sentence. Last one.');
  assert(dense.startsWith('Hello! World.'), 'Must preserve adjacent punctuated sentences');
  assert.strictEqual(dense.split('Last one.').length - 1, 1, 'Must not repeat the unpunctuated tail');
  assert.strictEqual(parseAndCleanSubtitles('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nThis &amp;amp; that.'), 'This & that.');

  const selected = pickSubtitleTrack({
    language: 'en',
    automatic_captions: { 'fr-orig': [{ ext: 'vtt' }], 'en-orig': [{ ext: 'vtt' }] },
  }, 'fr');
  assert.strictEqual(selected.key, 'en-orig', 'Prefer video language over another original auto track');

  // 2. Markdown & filename
  const md = buildMarkdown({
    title: 'Test Video',
    channel: 'Test Channel',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    sourceLang: 'en',
    targetLang: 'fr',
    targetLabel: 'Français',
    transcript: 'Bonjour tout le monde.',
  });
  assert(md.includes('# Test Video'));
  assert(md.includes('- **Channel:** Test Channel'));
  assert(md.includes('Bonjour tout le monde.'));
  assert.strictEqual(sanitizeFilename('Hello: World / Test? *Video*', 'fr'), 'Hello World Test Video (FR).md');

  // 3. Persistent store, 429 failover, checkpoint persistence & automatic resume
  const tmpStore = fs.mkdtempSync(path.join(os.tmpdir(), 'tsyt-store-test-'));
  try {
    const videoId = 'test5hrvid1';
    const para = 'This is a long sentence from a five hour lecture about artificial intelligence and software engineering. '.repeat(25).trim();
    const longTranscript = [para, para + ' Part two.', para + ' Part three.', para + ' Part four.'].join('\n\n');

    // Immediate preservation of original transcript
    const saved = store.saveExtractedTranscript(
      videoId,
      {
        metadata: { title: 'Five Hour Test', channel: 'Test', url: 'https://www.youtube.com/watch?v=' + videoId, sourceLang: 'en' },
        transcript: longTranscript,
        originalMarkdown: '# Five Hour Test\n\n' + longTranscript,
        originalFilename: 'Five Hour Test.md',
      },
      tmpStore
    );
    assert(fs.existsSync(saved.originalMdPath), 'Original .md must be preserved immediately');
    const loaded = store.loadExtractedTranscript(videoId, tmpStore);
    assert.strictEqual(loaded.transcript, longTranscript, 'Loaded original transcript must match');

    // Simulate HTTP 429 on google_gtx -> automatic failover to google_clients5,
    // and abort after 2 chunks to verify persistent checkpoint + resume!
    let fetchCalls = 0;
    const abortCtrl = new AbortController();
    let translatedCount = 0;

    const mockFetchFailoverAndPause = async (url, opts) => {
      fetchCalls++;
      if (url.includes('translate.googleapis.com')) {
        return {
          ok: false,
          status: 429,
          headers: { get: () => '1' },
        };
      }
      if (url.includes('clients5.google.com')) {
        const bodyParams = new URLSearchParams(opts.body);
        const q = bodyParams.get('q') || '';
        translatedCount++;
        if (translatedCount === 3) {
          abortCtrl.abort();
          throw new Error('Cancelled by user');
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ['[FR] ' + q],
        };
      }
      return { ok: false, status: 503, headers: { get: () => null } };
    };

    let pausedErr = null;
    try {
      await translateTranscript(longTranscript, {
        videoId,
        sourceLang: 'en',
        targetLang: 'fr',
        targetLabel: 'Français',
        signal: abortCtrl.signal,
        storeBaseDir: tmpStore,
        fetchImpl: mockFetchFailoverAndPause,
        sleepImpl: async () => {},
        baseRateDelayMs: 0,
      });
    } catch (err) {
      pausedErr = err;
    }
    assert(pausedErr, 'First run should stop when aborted');

    // Verify checkpoint was persisted with 2 completed chunks
    const cp = store.loadCheckpoint(videoId, 'fr', tmpStore);
    assert.strictEqual(cp.completedCount, 2, 'Checkpoint should have 2 completed chunks');
    assert.strictEqual(cp.status, 'paused', 'Checkpoint status should be paused');

    // Resume from checkpoint: chunks 0 and 1 must NOT be re-fetched!
    let resumeFetchCalls = 0;
    const mockFetchResume = async (url, opts) => {
      resumeFetchCalls++;
      if (url.includes('translate.googleapis.com')) {
        const bodyParams = new URLSearchParams(opts.body);
        const q = bodyParams.get('q') || '';
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => [[['[FR-RESUMED] ' + q]]],
        };
      }
      return { ok: false, status: 500, headers: { get: () => null } };
    };

    const resumed = await translateTranscript(longTranscript, {
      videoId,
      sourceLang: 'en',
      targetLang: 'fr',
      targetLabel: 'Français',
      storeBaseDir: tmpStore,
      fetchImpl: mockFetchResume,
      sleepImpl: async () => {},
      baseRateDelayMs: 0,
    });

    assert.strictEqual(resumed.resumedFromChunk, 2, 'Should resume from chunk 2');
    assert.strictEqual(resumeFetchCalls, cp.totalChunks - 2, 'Should only translate remaining chunks');
    assert(resumed.transcript.includes('[FR]'), 'Should preserve earlier checkpointed chunks');
    assert(resumed.transcript.includes('[FR-RESUMED]'), 'Should include newly translated chunks');

    const finalCp = store.loadCheckpoint(videoId, 'fr', tmpStore);
    assert.strictEqual(finalCp.status, 'complete', 'Final checkpoint status should be complete');
    assert(fetchCalls >= 3, 'Should have attempted primary then failover');
  } finally {
    fs.rmSync(tmpStore, { recursive: true, force: true });
  }

  // A 200 response may contain only a fragment of a long chunk.
  const source = 'A complete sentence about transcription quality and translation accuracy. '.repeat(8);
  const guarded = await translateTranscript(source, {
    sourceLang: 'en',
    targetLang: 'fr',
    baseRateDelayMs: 0,
    sleepImpl: async () => {},
    fetchImpl: async (url, opts) => {
      const q = new URLSearchParams(opts.body).get('q');
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => url.includes('translate.googleapis.com')
          ? [[['Only the first sentence.']]]
          : ['[FR] ' + q],
      };
    },
  });
  assert.strictEqual(guarded.providerStats.google_gtx, undefined, 'Truncated response must not be checkpointed');
  assert.strictEqual(guarded.providerStats.google_clients5, 1, 'Should try another provider');
  assert(guarded.transcript.includes('[FR] '), 'Should use the complete translation');

  // clients5 may return several translated segments; joining only the first loses text.
  const sourceWithSegments = 'A complete sentence about transcription quality. '.repeat(7);
  const segmented = await translateTranscript(sourceWithSegments, {
    sourceLang: 'en',
    targetLang: 'fr',
    baseRateDelayMs: 0,
    sleepImpl: async () => {},
    fetchImpl: async (url, opts) => {
      if (url.includes('translate.googleapis.com')) {
        return { ok: false, status: 429, headers: { get: () => null } };
      }
      const q = new URLSearchParams(opts.body).get('q');
      const middle = Math.floor(q.length / 2);
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => [[q.slice(0, middle)], [q.slice(middle)]],
      };
    },
  });
  assert.strictEqual(segmented.transcript, sourceWithSegments.trim(), 'Must keep all translated segments');

  console.log('All unit tests (VTT dedup, store, 429 failover, checkpoint & resume) passed!');
}

async function runLiveTest(videoUrl) {
  console.log(`\nRunning live test on: ${videoUrl}`);
  const extracted = await fetchTranscriptWithYtDlp(videoUrl, 'fr', {
    onProgress: (p) => console.log(`[${p.percent}%] ${p.message}`),
  });
  console.log(`Title: ${extracted.title}`);
  console.log(`Channel: ${extracted.channel}`);
  console.log(`Duration: ${extracted.duration}s (${(extracted.duration / 3600).toFixed(2)} hours)`);
  console.log(`Original transcript: ${extracted.transcript.length} chars, ${extracted.transcript.split(/\s+/).length} words`);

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
  const saved = store.saveExtractedTranscript(extracted.videoId, {
    metadata: extracted,
    transcript: extracted.transcript,
    originalMarkdown,
    originalFilename,
  });
  console.log(`Original preserved immediately at: ${saved.originalMdPath}`);

  const translated = await translateTranscript(extracted.transcript, {
    videoId: extracted.videoId,
    sourceLang: extracted.sourceLang,
    targetLang: 'fr',
    targetLabel: 'Français',
    onProgress: (p) => console.log(`[${p.percent}%] ${p.message}`),
  });

  console.log(`Translation complete! Provider stats:`, translated.providerStats);
  console.log(`Translated length: ${translated.transcript.length} chars, ${translated.transcript.split(/\s+/).length} words`);
}

(async () => {
  await runUnitTests();
  if (process.argv[2]) {
    await runLiveTest(process.argv[2]);
  }
})().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
