// Adapter for gusdur.net — situs resmi arsip karya Gus Dur (Abdurrahman Wahid).
//
// Site structure (WordPress):
//   - Kategori utama: /karya-tulis/artikel-kolom-gus-dur/ (2A Artikel & Kolom)
//   - Pagination: /karya-tulis/artikel-kolom-gus-dur/page/2/, /page/3/, ...
//   - Sub-kategori lain: wawancara-gus-dur, bahasa-inggris-gus-dur, transkrip-lisan-gus-dur
//
// Article page structure:
//   <article id="post-NNN" class="post-item ...">
//     <header class="post-head">
//       <h1 class="post-title">JUDUL</h1>
//       <ul class="meta-post">
//         <li>...<span class="cat-links">[kategori]</span>...</li>
//         <li>...Arsip Tahun: [tahun]...</li>
//       </ul>
//     </header>
//     <div class="post-thumb">[gambar]</div>
//     <div class="post-content"> atau <div class="entry-content-inner">
//       <p>Oleh: K.H. Abdurrahman Wahid</p>
//       <p>[paragraf konten]</p>
//       <h2>[sub-judul]</h2>
//       <p>[paragraf]</p>
//       ...
//     </div>
//   </article>

import * as cheerio from 'cheerio';
import type { Adapter, Block, IndexEntry, ScrapedEntry } from '../lib/types';

function slugFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    // /insya-allah-saya-serius/ -> 'insya-allah-saya-serius'
    // /karya-tulis/artikel-kolom-gus-dur/insya-allah... -> last segment
    return parts[parts.length - 1] || 'untitled';
  } catch {
    return 'untitled';
  }
}

function cleanText(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

// Detect whether a <p> is meta-info we should drop (Oleh:, Arsip Tahun:, Sumber Gambar:)
function isMetaParagraph(text: string): boolean {
  const t = text.trim();
  if (/^oleh:\s/i.test(t)) return true;
  if (/^arsip tahun:/i.test(t)) return true;
  if (/^sumber gambar:/i.test(t)) return true;
  if (/^kategori:/i.test(t)) return true;
  // Pure category breadcrumbs like "2A Artikel & Kolom, Judul Tulisan, Karya Tulis Gus Dur Arsip Tahun: 2025"
  if (/artikel\s*&\s*kolom.*arsip tahun/i.test(t)) return true;
  return false;
}

function entryNumberFromUrl(url: string): number | undefined {
  // gusdur.net doesn't use entry numbers in URL. Try post ID from <article id="post-NNN">
  // (handled in parseEntry). Return undefined here.
  return undefined;
}

export const adapter: Adapter = {
  name: 'gusdur-net',

  listEntries(html: string, baseUrl: string): IndexEntry[] {
    const $ = cheerio.load(html);
    const base = new URL(baseUrl, 'https://gusdur.net');
    const root = `${base.protocol}//${base.host}`;

    // Collect ALL (url, title) pairs first, then pick the best title per URL.
    // Why: on gusdur.net list pages, each post appears in 2 <a> tags — one
    // wrapping the thumbnail <img> (so .text() returns image attrs, not a
    // real title), and one wrapping the actual post title text. We must not
    // dedupe by URL before we've seen both, or we'd skip the text version.
    const candidates: Array<{ url: string; title: string }> = [];
    const excluded = new Set([
      'video', 'lingkaran', 'sembilan-nilai-utama-gus-dur',
      'biografi-penghargaan', 'penghargaan', 'peta-intelektualisme-dan-tema-pokok-pemikiran-gus-dur',
      'tentang-kami', 'karya-tulis', 'rumpun', 'tahun', 'tag', 'category',
      'author', 'page', 'wp-content', 'wp-includes', 'lingkaran-keluarga',
      'foto', 'feed', 'wp-json', 'xmlrpc.php',
    ]);
    const navTitles = new Set([
      'Karya Tulis', 'Video', 'Foto', 'Keluarga', 'Sahabat', 'Guru',
      'Biografi', 'Penghargaan', 'Tentang Kami', 'Kampung Gusdurian',
      'Gusdur.Net', 'Beranda', 'Home',
    ]);

    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      let full: string;
      if (href.startsWith('http')) {
        if (!href.includes('gusdur.net')) return;
        full = href;
      } else if (href.startsWith('/')) {
        full = root + href;
      } else {
        return;
      }
      try {
        const u = new URL(full);
        const parts = u.pathname.split('/').filter(Boolean);
        // Article URLs have exactly 1 path segment (the slug)
        if (parts.length !== 1) return;
        const slug = parts[0];
        if (excluded.has(slug)) return;
        if (slug.startsWith('page')) return;
        if (slug.endsWith('.php') || slug.endsWith('.json')) return;
      } catch {
        return;
      }

      const title = cleanText($(el).text());
      if (!title || title.length < 5) return;
      // Skip titles that contain leftover HTML tag artifacts (img attrs)
      if (/<[a-z!]/i.test(title)) return;
      if (navTitles.has(title)) return;
      candidates.push({ url: full, title });
    });

    // Dedupe by URL, keeping the longest title (the actual post title tends to
    // be longer than short nav/category labels).
    const byUrl = new Map<string, string>();
    for (const c of candidates) {
      const existing = byUrl.get(c.url);
      if (!existing || c.title.length > existing.length) {
        byUrl.set(c.url, c.title);
      }
    }

    const out: IndexEntry[] = Array.from(byUrl.entries())
      .map(([url, title], i) => ({ url, number: i + 1, title }))
      .sort((a, b) => a.url.localeCompare(b.url));

    return out;
  },

  parseEntry(html: string, url: string): ScrapedEntry {
    const $ = cheerio.load(html);
    const slug = slugFromUrl(url);

    // Title from <h1 class="post-title"> (most reliable on article pages)
    let title = '';
    const $h1 = $('h1.post-title').first();
    if ($h1.length) {
      title = cleanText($h1.text());
    }
    if (!title) {
      // fallback to <title> tag
      const titleTag = $('title').first().text().trim();
      title = titleTag.includes(' - ') ? titleTag.split(' - ')[0].trim() : titleTag;
    }
    if (!title) title = slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

    // Find <article> container
    const $article = $('article').first();
    if ($article.length === 0) {
      throw new Error('could not locate <article> container on gusdur.net page');
    }

    // Extract post ID from id="post-NNN"
    const articleId = $article.attr('id') || '';
    const idMatch = articleId.match(/post-(\d+)/);
    const postId = idMatch ? parseInt(idMatch[1], 10) : undefined;

    // Extract year from "Arsip Tahun: YYYY" in meta
    let year: number | undefined;
    $article.find('.meta-post').find('li').each((_, li) => {
      const t = $(li).text();
      const m = t.match(/arsip tahun:\s*(\d{4})/i);
      if (m) year = parseInt(m[1], 10);
    });

    // Find content area — try multiple selectors
    let $content = $article.find('.post-content').first();
    if ($content.length === 0) $content = $article.find('.entry-content-inner').first();
    if ($content.length === 0) $content = $article.find('.entry-content').first();
    if ($content.length === 0) {
      // fallback: use entire article body
      $content = $article;
    }

    // === Extract "Catatan Tulisan" bibliographic widget from sidebar ===
    // Structure:
    //   <section class="widget ... widget_catatan_tulisan ...">
    //     <h2>Catatan Tulisan</h2>
    //     <p>Ditulis pada tahun<b> 1983</b></p>
    //     <p>Pertama kali dipublikasikan di:</p>
    //     <ul><li><strong>Majalah Tempo No.49 Th.XII, 5 Februari 1983</strong></li></ul>
    //     <p>Dipublikasikan kembali di dalam:</p>
    //     <ul><li>...</li><li>...</li></ul>
    //   </section>
    let firstPublishedIn: string | undefined;
    let republishedIn: string[] | undefined;
    let catatanYear: number | undefined;
    const $catatan = $('section.widget_catatan_tulisan').first();
    if ($catatan.length) {
      // "Ditulis pada tahun <b>YYYY</b>"
      $catatan.find('p').each((_, p) => {
        const t = cleanText($(p).text());
        const m = t.match(/ditulis pada tahun\s*(\d{4})/i);
        if (m) catatanYear = parseInt(m[1], 10);
      });
      // Find the two <ul> blocks: first = first published, second = republished
      const $uls = $catatan.find('ul');
      if ($uls.length >= 1) {
        // First <ul> = first publication
        const items1: string[] = [];
        $uls.eq(0).find('li').each((_, li) => {
          const t = cleanText($(li).text());
          if (t) items1.push(t);
        });
        if (items1.length) firstPublishedIn = items1.join('; ');
      }
      if ($uls.length >= 2) {
        // Second <ul> = republished in (books)
        const items2: string[] = [];
        $uls.eq(1).find('li').each((_, li) => {
          const t = cleanText($(li).text());
          if (t) items2.push(t);
        });
        if (items2.length) republishedIn = items2;
      }
    }
    // Prefer year from Catatan Tulisan (more specific) over "Arsip Tahun"
    const finalYear = catatanYear ?? year;

    const blocks: Block[] = [];

    $content.children().each((_, el) => {
      const $el = $(el);
      const tag = el.tagName.toLowerCase();
      const text = cleanText($el.text());

      if (tag === 'p') {
        if (!text) return;
        // Skip meta paragraphs (Oleh:, Arsip Tahun:, Sumber Gambar:, category breadcrumbs)
        if (isMetaParagraph(text)) return;
        // Skip if it's just an image caption or empty after stripping
        if (text.length < 10) return;
        blocks.push({ kind: 'translation', lang: 'id', text });
        return;
      }

      if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
        if (!text) return;
        blocks.push({ kind: 'heading', level: tag === 'h2' ? 2 : tag === 'h3' ? 3 : 4, text });
        return;
      }

      if (tag === 'blockquote') {
        if (!text) return;
        blocks.push({ kind: 'quote', text, citation: 'Gus Dur' });
        return;
      }

      if (tag === 'ul' || tag === 'ol') {
        // Convert list items to a single translation block with bullet markers
        const items: string[] = [];
        $el.find('li').each((_, li) => {
          const t = cleanText($(li).text());
          if (t) items.push(`• ${t}`);
        });
        if (items.length) {
          blocks.push({ kind: 'translation', lang: 'id', text: items.join('\n') });
        }
        return;
      }

      // Skip div, span, figure, img, etc. (their content is captured in <p> above)
    });

    // If no blocks found (rare), try all <p> in article as last resort
    if (blocks.length === 0) {
      $article.find('p').each((_, p) => {
        const $p = $(p);
        const t = cleanText($p.text());
        if (!t || t.length < 20) return;
        if (isMetaParagraph(t)) return;
        blocks.push({ kind: 'translation', lang: 'id', text: t });
      });
    }

    return {
      title,
      slug,
      blocks,
      entryNumber: postId, // use post ID as a stable identifier
      metaDescription: year ? `Tahun: ${year}` : undefined,
      year: finalYear,
      firstPublishedIn,
      republishedIn,
    };
  },
};
