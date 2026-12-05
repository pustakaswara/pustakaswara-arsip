// Convert ScrapedEntry blocks -> Markdown body, and build full file with YAML frontmatter.

import matter from 'gray-matter';
import * as crypto from 'crypto';
import type {
  Block,
  ScrapedEntry,
  WorkFrontmatter,
  QuotesFrontmatter,
} from './types';

function normalizeForHash(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function computeHash(text: string): string {
  return 'sha256:' + crypto.createHash('sha256').update(normalizeForHash(text)).digest('hex').slice(0, 16);
}

// gray-matter / js-yaml cannot dump undefined values. Strip them recursively.
function stripUndefined<T>(obj: T): T {
  if (Array.isArray(obj)) return obj.map(stripUndefined) as unknown as T;
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return obj;
}

function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  // For Arabic, count by whitespace as well; close enough for metadata.
  return cleaned.split(/\s+/).length;
}

function countArabicChars(text: string): number {
  // Count only Arabic-script characters (with or without diacritics)
  const arabic = text.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g);
  return arabic ? arabic.length : 0;
}

// Render blocks to markdown body. Layout chosen so the reader can read the
// translation continuously while the Arabic original sits beside it as a
// blockquote, mirroring the structure used in classical bilingual editions.
export function blocksToMarkdown(blocks: Block[]): string {
  const lines: string[] = [];
  for (const b of blocks) {
    switch (b.kind) {
      case 'arabic': {
        // RTL blockquote; preserve as a single paragraph
        const text = b.text.trim();
        if (text) lines.push('', `> ${text}`, '');
        break;
      }
      case 'translation': {
        const text = b.text.trim();
        if (text) lines.push('', text, '');
        break;
      }
      case 'heading': {
        const prefix = '#'.repeat(Math.max(1, Math.min(6, b.level)));
        const anchor = b.id ? ` {#${b.id}}` : '';
        lines.push('', `${prefix} ${b.text}${anchor}`, '');
        break;
      }
      case 'note': {
        const text = b.text.trim();
        if (text) lines.push('', `*${text}*`, '');
        break;
      }
      case 'quote': {
        const text = b.text.trim();
        const cite = b.citation ? `\n> — ${b.citation}` : '';
        if (text) lines.push('', `> ${text}${cite}`, '');
        break;
      }
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export interface BuildWorkFileInput {
  entry: ScrapedEntry;
  personSlug: string;
  collectionSlug: string;
  category: WorkFrontmatter['category'];
  author: string;
  authorArabic?: string;
  authorRole?: string;
  authorDates?: string;
  sourceName: string;
  sourceCollector?: string;
  sourceSection?: string;
  sourcePublisher?: string;
  languageOriginal: string;
  languageContent?: string;
  topics?: string[];
}

export function buildWorkFile(input: BuildWorkFileInput): { frontmatter: WorkFrontmatter; body: string; content: string } {
  const { entry } = input;
  const body = blocksToMarkdown(entry.blocks);

  // Primary content for hashing = all translation text concatenated
  const translationText = entry.blocks
    .filter((b): b is Extract<Block, { kind: 'translation' }> => b.kind === 'translation')
    .map((b) => b.text)
    .join('\n');
  const arabicText = entry.blocks
    .filter((b): b is Extract<Block, { kind: 'arabic' }> => b.kind === 'arabic')
    .map((b) => b.text)
    .join('\n');

  const content_hash = computeHash(translationText || arabicText || body);
  const word_count = countWords(translationText || body);
  const char_count_arabic = countArabicChars(arabicText) || undefined;

  const entryNum = entry.entryNumber;
  const idParts = [input.personSlug, input.collectionSlug, input.category];
  if (entryNum !== undefined) idParts.push(String(entryNum).padStart(3, '0'));
  const id = idParts.join('-');

  const frontmatter: WorkFrontmatter = {
    id,
    title: entry.title,
    title_original: entry.titleOriginal,
    slug: entry.slug,
    author: input.author,
    author_arabic: input.authorArabic,
    author_role: input.authorRole,
    author_dates: input.authorDates,
    source_url: '', // filled by caller
    source_name: input.sourceName,
    source_collector: input.sourceCollector,
    source_section: input.sourceSection,
    source_publisher: input.sourcePublisher,
    category: input.category,
    language: input.languageContent || input.languageOriginal,
    language_original: input.languageOriginal,
    topics: input.topics ?? [],
    scraped_at: new Date().toISOString(),
    scraper_version: '1.0',
    content_hash,
    word_count,
    char_count_arabic: char_count_arabic,
    entry_number: entryNum,
    section_original: entry.sectionOriginal,
    year: entry.year,
    first_published_in: entry.firstPublishedIn,
    republished_in: entry.republishedIn,
  };

  const md = matter.stringify(body, stripUndefined(frontmatter) as unknown as Record<string, unknown>);
  return { frontmatter, body, content: md };
}

export interface BuildQuotesFileInput {
  personSlug: string;
  topic: string;
  author: string;
  authorArabic?: string;
  languageOriginal: string;
  aggregatedFrom: Array<{ source: string; url: string }>;
  quotes: Array<{ text: string; citation?: string; arabic?: string }>;
}

export function buildQuotesFile(input: BuildQuotesFileInput): { frontmatter: QuotesFrontmatter; content: string } {
  const allText = input.quotes.map((q) => q.text).join('\n');
  const content_hash = computeHash(allText);
  const id = `quotes-${input.personSlug}-${input.topic}`;

  const frontmatter: QuotesFrontmatter = {
    id,
    title: `Kumpulan kutipan: ${input.topic} (${input.author})`,
    author: input.author,
    author_arabic: input.authorArabic,
    language: 'en',
    language_original: input.languageOriginal,
    aggregated_from: input.aggregatedFrom,
    quote_count: input.quotes.length,
    topics: [input.topic],
    scraped_at: new Date().toISOString(),
    scraper_version: '1.0',
    content_hash,
  };

  const lines: string[] = [`# ${frontmatter.title}`, ''];
  input.aggregatedFrom.forEach((src, i) => {
    lines.push(`## Sumber ${i + 1}: ${src.source}`, '', `URL: ${src.url}`, '');
  });
  lines.push('---', '');
  input.quotes.forEach((q, i) => {
    lines.push(`### Kutipan ${i + 1}`);
    if (q.arabic) {
      lines.push('', `> ${q.arabic}`, '');
    }
    lines.push(`> ${q.text}`);
    if (q.citation) lines.push(`> — ${q.citation}`);
    lines.push('');
  });

  const md = matter.stringify(lines.join('\n'), stripUndefined(frontmatter) as unknown as Record<string, unknown>);
  return { frontmatter, content: md };
}
