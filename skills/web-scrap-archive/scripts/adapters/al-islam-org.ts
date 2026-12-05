// Adapter for al-islam.org Nahjul Balagha pages.
//
// Page structure (Drupal 7):
//   <article>
//     <div class="field-name-body">
//       <div class="field-items">
//         <div class="field-item even" property="so:text">
//           <p><em>intro note in English</em></p>
//           <blockquote class="rtl"><p>arabic section heading</p></blockquote>
//           <p>English translation paragraph</p>
//           <blockquote class="rtl"><p>arabic original</p></blockquote>
//           <h2><a name="anchor">Section Title</a></h2>
//           ...
//         </div>
//       </div>
//     </div>
//   </article>
//
// Index page (e.g. /nahjul-balagha-part-1-sermons) lists entries as links like:
//   /nahjul-balagha-part-1-sermons/sermon-1-praise-due-allah-whose-worth-cannot-be-described

import * as cheerio from 'cheerio';
import type { Adapter, Block, IndexEntry, ScrapedEntry } from '../lib/types';

function detectEntryNumber(url: string, title: string): number | undefined {
  // From URL: /sermon-1-... or /letter-1-...
  const urlMatch = url.match(/\/(?:sermon|letter|saying|hikmah|hadith)-(\d+)-/i);
  if (urlMatch) return parseInt(urlMatch[1], 10);
  // From title: "Sermon 1: ..." or "Letter 1: ..."
  const titleMatch = title.match(/^(?:Sermon|Letter|Saying|Hikmah|Hadith)\s+(\d+):/i);
  if (titleMatch) return parseInt(titleMatch[1], 10);
  return undefined;
}

function slugFromUrl(url: string): string {
  const u = new URL(url, 'https://al-islam.org');
  const parts = u.pathname.split('/').filter(Boolean);
  return parts[parts.length - 1] || 'untitled';
}

function titleFromUrl(url: string): string {
  const slug = slugFromUrl(url);
  // Convert "sermon-1-praise-due-allah-whose-worth-cannot-be-described" -> "Sermon 1: Praise Due Allah Whose Worth Cannot Be Described"
  const m = slug.match(/^(sermon|letter|saying|hikmah|hadith)-(\d+)-(.*)$/i);
  if (m) {
    const kind = m[1].charAt(0).toUpperCase() + m[1].slice(1);
    const num = m[2];
    const rest = m[3]
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
    return `${kind} ${num}: ${rest}`;
  }
  return slug.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function isArabic(text: string): boolean {
  const arabicChars = (text.match(/[\u0600-\u06FF]/g) || []).length;
  return arabicChars > 5;
}

function cleanText(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

export const adapter: Adapter = {
  name: 'al-islam-org',

  listEntries(html: string, baseUrl: string): IndexEntry[] {
    const $ = cheerio.load(html);
    const base = new URL(baseUrl, 'https://al-islam.org');
    const root = `${base.protocol}//${base.host}`;
    // Pattern of entry URLs on al-islam.org Nahjul Balagha index pages.
    // Part 1 = sermons, Part 2 = letters-and-sayings. Both contain sermon-/letter-/saying- slugs.
    const pattern = /^\/nahjul-balagha-part-[12]-(?:sermons|letters-and-sayings)\/(?:sermon-\d+-|letter-\d+-|saying-\d+-)/i;
    const seen = new Set<string>();
    const out: IndexEntry[] = [];

    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      let full: string;
      if (href.startsWith('http')) {
        if (!href.includes('al-islam.org')) return;
        full = href;
      } else if (href.startsWith('/')) {
        full = root + href;
      } else {
        return;
      }
      try {
        const u = new URL(full);
        if (!pattern.test(u.pathname)) return;
      } catch {
        return;
      }
      if (seen.has(full)) return;
      seen.add(full);
      const title = cleanText($(el).text());
      if (!title || title.length < 3) return;
      const number = detectEntryNumber(full, title) ?? 0;
      out.push({ url: full, number, title });
    });

    // Dedup by number, keep first occurrence
    const byNumber = new Map<number, IndexEntry>();
    for (const e of out) {
      if (!byNumber.has(e.number)) byNumber.set(e.number, e);
    }
    return Array.from(byNumber.values()).sort((a, b) => a.number - b.number);
  },

  parseEntry(html: string, url: string): ScrapedEntry {
    const $ = cheerio.load(html);
    const slug = slugFromUrl(url);

    // Title: prefer <title> tag's first segment (before " | ")
    let title = '';
    const titleTag = $('title').first().text().trim();
    if (titleTag.includes('|')) {
      title = titleTag.split('|')[0].trim();
    } else {
      title = titleTag || titleFromUrl(url);
    }

    // Find main content container
    const $body = $('div.field-name-body div.field-item').first();
    if ($body.length === 0) {
      throw new Error('could not locate field-name-body container on al-islam.org page');
    }

    const blocks: Block[] = [];

    // The first <p><em>...</em></p> is usually an English intro note describing the sermon
    let introCaptured = false;

    $body.children().each((_, el) => {
      const $el = $(el);
      const tag = el.tagName.toLowerCase();

      if (tag === 'blockquote') {
        const isRtl = $el.hasClass('rtl') || $el.attr('dir') === 'rtl';
        const text = cleanText($el.text());
        if (!text) return;
        if (isArabic(text) || isRtl) {
          blocks.push({ kind: 'arabic', text });
        } else {
          // non-Arabic blockquote = note or quote
          blocks.push({ kind: 'note', text });
        }
        return;
      }

      if (tag === 'p') {
        const $em = $el.find('em').first();
        const text = cleanText($el.text());
        if (!text) return;
        // Italic-only intro paragraph = note
        if ($em.length && $em.text().trim() === text && !introCaptured) {
          blocks.push({ kind: 'note', text });
          introCaptured = true;
          return;
        }
        if (isArabic(text)) {
          blocks.push({ kind: 'arabic', text });
        } else {
          blocks.push({ kind: 'translation', lang: 'en', text });
        }
        return;
      }

      if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
        const $a = $el.find('a').first();
        const text = cleanText($el.text());
        if (!text) return;
        const id = $a.attr('name') || $a.attr('id') || $el.attr('id');
        blocks.push({ kind: 'heading', level: tag === 'h2' ? 2 : tag === 'h3' ? 3 : 4, text, id });
        return;
      }

      // Other tags (div, span) — recurse into their children text
      // Skip nav/footer-ish junk by checking content length
      const text = cleanText($el.text());
      if (text.length > 20 && isArabic(text)) {
        blocks.push({ kind: 'arabic', text });
      } else if (text.length > 20) {
        blocks.push({ kind: 'translation', lang: 'en', text });
      }
    });

    // Section original = first Arabic blockquote (usually the Arabic heading like "ومن خطبة له (عليه السلام)")
    const firstArabic = blocks.find((b) => b.kind === 'arabic');
    const sectionOriginal = firstArabic && firstArabic.kind === 'arabic' ? firstArabic.text : undefined;

    // Title original: try og:description or meta description for Arabic heading
    let titleOriginal: string | undefined;
    const metaDesc = $('meta[name="description"]').attr('content') || '';
    const arabicInMeta = metaDesc.match(/([\u0600-\u06FF][\u0600-\u06FF\s\.,،؛:!؟()"'\/-]{10,})/);
    if (arabicInMeta) titleOriginal = arabicInMeta[1].trim();

    const entryNumber = detectEntryNumber(url, title);

    return {
      title,
      titleOriginal,
      slug,
      sectionOriginal,
      blocks,
      entryNumber,
      metaDescription: metaDesc,
    };
  },
};
