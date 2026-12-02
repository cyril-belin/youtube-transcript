'use strict';

function sanitizeFilename(title, targetLang) {
  const base = (title || 'youtube-transcript')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .trim();

  const slug = base || 'youtube-transcript';
  const suffix = targetLang && targetLang !== 'original' ? ` (${targetLang.toUpperCase()})` : '';
  return `${slug}${suffix}.md`;
}

function buildMarkdown({ title, channel, url, sourceLang, targetLang, targetLabel, transcript }) {
  const safeTitle = (title || 'Untitled Video').replace(/\r?\n/g, ' ').trim();
  const safeChannel = (channel || 'Unknown Channel').replace(/\r?\n/g, ' ').trim();
  const langLine =
    targetLang && targetLang !== 'original'
      ? `${targetLabel || targetLang}${sourceLang && sourceLang !== targetLang ? ` (translated from ${sourceLang})` : ''}`
      : `Original${sourceLang ? ` (${sourceLang})` : ''}`;

  return [
    `# ${safeTitle}`,
    '',
    `- **Channel:** ${safeChannel}`,
    `- **Original URL:** ${url}`,
    `- **Language:** ${langLine}`,
    '',
    '---',
    '',
    transcript.trim(),
    '',
  ].join('\n');
}

module.exports = {
  sanitizeFilename,
  buildMarkdown,
};
