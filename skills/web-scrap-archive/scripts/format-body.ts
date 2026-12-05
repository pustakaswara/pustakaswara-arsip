#!/usr/bin/env bun
// format-body.ts — Insert a structured header (Title + "Oleh:" byline) at the
// top of the body, AFTER any TTS source note that was prepended by
// add-source-note.ts. The result is a body that reads (top to bottom):
//
//   <TTS source note paragraph>     ← prepended by add-source-note.ts
//
//   # <Title>                       ← injected by this script
//
//   Oleh: <Author>                  ← injected by this script
//                                     (also role/dates if present)
//
//   <actual content body>           ← original scraped content
//
// Why a separate script: add-source-note.ts only handles the prose note that
// TTS reads aloud as a single sentence. The Title + Oleh byline is a visual
// + structural header (markdown heading + byline paragraph) — different
// concern, so it lives in its own script. Run order:
//   1. scrape.ts          (generate raw .md)
//   2. translate.ts       (if EN→ID needed)
//   3. strip-arabic.ts    (if Arabic blockquotes need removal)
//   4. add-source-note.ts (prepend TTS source note)
//   5. format-body.ts     (THIS: inject Title + Oleh after the note)
//
// Idempotent: detects existing "# <title>" heading and "Oleh:" byline and
// strips them before re-injecting, so --force is safe.
//
// Usage:
//   bun run skills/web-scrap-archive/scripts/format-body.ts \
//     --input archives/gus-dur/works/gusdur-net/artikel
//
//   Single file:
//   bun run skills/web-scrap-archive/scripts/format-body.ts --file path.md
//
//   Skip files that already have the structure (default behavior; --force to rebuild):
//   ... --force

import * as fs from 'fs';
import * as path from 'path';
import matter from 'gray-matter';

interface Args {
  input?: string;
  file?: string;
  force?: boolean;
}

function parseArgs(argv: string[]): Args {
  const out: Args = {};
  let i = 0;
  while (i < argv.length) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        (out as any)[key] = true;
        i++;
      } else {
        (out as any)[key] = next;
        i += 2;
      }
    } else {
      i++;
    }
  }
  return out;
}

function stripU(obj: any): any {
  if (Array.isArray(obj)) return obj.map(stripU);
  if (obj && typeof obj === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      o[k] = stripU(v);
    }
    return o;
  }
  return obj;
}

// Build the byline string from frontmatter author fields.
// Example: "Oleh: K.H. Abdurrahman Wahid (Presiden RI ke-4, 1940-2009 Masehi)"
//
// TTS note: avoid bare "M" or "H" — write "Masehi"/"Hijriah" in full so TTS
// reads them as words, not letters.
function buildByline(fm: Record<string, any>): string {
  const author = String(fm.author || '').trim();
  if (!author) return '';
  const role = String(fm.author_role || '').trim();
  // Normalize "1940-2009 M" → "1940 sampai 2009 Masehi"
  let dates = String(fm.author_dates || '').trim();
  if (dates) {
    // Replace trailing " M" with " Masehi"
    dates = dates.replace(/\s+M$/i, ' Masehi');
    // Replace "YYYY-YYYY" range with "YYYY sampai YYYY"
    dates = dates.replace(/(\d{4})\s*[-–—]\s*(\d{4})/g, '$1 sampai $2');
  }
  const extras: string[] = [];
  if (role) extras.push(role);
  if (dates) extras.push(dates);
  if (extras.length) {
    return `Oleh: ${author} (${extras.join(', ')})`;
  }
  return `Oleh: ${author}`;
}

// Strip any existing injected header (Title heading + Oleh byline) from the
// body so --force is safe. We recognize our own injections by:
//   - A "# <title>" heading at the start of the body (or right after the TTS note)
//   - An "Oleh: ..." paragraph immediately after
// We also strip any leading blank lines.
function stripExistingHeader(body: string, title: string): string {
  let b = body;
  // The body may start with a TTS note paragraph, then optional blank lines,
  // then our injected "# <title>" heading. We only strip the heading + byline,
  // never the TTS note (that's add-source-note.ts's job).
  // Strategy: split body into paragraphs, find and remove the heading + byline.
  const lines = b.split('\n');
  const out: string[] = [];
  let skipByline = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    // Detect our injected heading: "# <title>" (title may have YAML quotes)
    if (trimmed.startsWith('# ')) {
      const headingTitle = trimmed.slice(2).trim().replace(/^['"]|['"]$/g, '');
      // Match if heading title equals frontmatter title (case-insensitive, whitespace-flexible)
      const titleNorm = title.toLowerCase().replace(/\s+/g, ' ').trim();
      const headNorm = headingTitle.toLowerCase().replace(/\s+/g, ' ').trim();
      if (headNorm === titleNorm || headNorm === titleNorm.replace(/^['"]|['"]$/g, '')) {
        // Skip this heading line, and set flag to skip the following byline
        skipByline = true;
        continue;
      }
    }
    if (skipByline) {
      // Skip the byline line and any immediately following blank line
      if (trimmed.startsWith('Oleh:')) {
        continue;
      }
      if (trimmed === '') {
        // Skip one blank line after byline, then stop skipping
        skipByline = false;
        continue;
      }
      skipByline = false;
    }
    out.push(line);
  }
  return out.join('\n').replace(/^\n+/, '');
}

function processFile(filePath: string, force: boolean): { ok: boolean; action: 'added' | 'skipped'; error?: string } {
  const raw = fs.readFileSync(filePath, 'utf8');
  let parsed;
  try {
    parsed = matter(raw);
  } catch (e) {
    return { ok: false, action: 'skipped', error: `YAML parse: ${(e as Error).message}` };
  }

  const fm: Record<string, any> = { ...(parsed.data || {}) };
  if (fm.body_formatted && !force) {
    return { ok: true, action: 'skipped' };
  }

  const title = String(fm.title || '').trim();
  if (!title) {
    return { ok: true, action: 'skipped' }; // nothing to inject without a title
  }
  const byline = buildByline(fm);

  let body = parsed.content;
  // Strip existing header (idempotency)
  body = stripExistingHeader(body, title);

  // Build new header: "# Title\n\nOleh: ...\n\n"
  const headerLines: string[] = [`# ${title}`];
  if (byline) headerLines.push('', byline);
  headerLines.push(''); // blank line before body
  const header = headerLines.join('\n');

  // The body currently starts with the TTS source note (if add-source-note ran).
  // We need to insert the header AFTER the note, not before it. The note is a
  // single paragraph followed by a blank line. So we split: first paragraph =
  // note, rest = content. Then we recompose: note + blank + header + content.
  //
  // If there's no TTS note (e.g. file never had add-source-note run), the
  // header just goes at the top.
  const bodyTrimmed = body.trim();
  const firstBlank = bodyTrimmed.indexOf('\n\n');
  let note: string;
  let rest: string;
  if (firstBlank > 0) {
    note = bodyTrimmed.slice(0, firstBlank).trim();
    rest = bodyTrimmed.slice(firstBlank + 2).trim();
  } else {
    // No blank-line separator → whole body is one paragraph (or empty)
    note = bodyTrimmed;
    rest = '';
  }

  // Detect if the first paragraph looks like a TTS source note (heuristic:
  // contains "ditulis oleh" or "disampaikan oleh" or "diucapkan oleh" or
  // "ditulis oleh" — keywords from our note templates). If yes, treat it as
  // the note and put the header after it. If no, treat the whole body as
  // content and put the header at the very top.
  const noteKeywords = ['ditulis oleh', 'disampaikan oleh', 'diucapkan oleh', 'ditulis oleh', 'berasal dari', 'dari arsip'];
  const looksLikeNote = noteKeywords.some((kw) => note.toLowerCase().includes(kw));

  let newBody: string;
  if (looksLikeNote && rest) {
    newBody = `${note}\n\n${header}\n${rest}\n`;
  } else {
    // No TTS note (or note is the entire body). Header goes at top.
    newBody = `${header}\n${bodyTrimmed}\n`;
  }

  fm.body_formatted = true;
  fm.body_formatted_at = new Date().toISOString();

  const md = matter.stringify(newBody, stripU(fm));
  fs.writeFileSync(filePath, md, 'utf8');
  return { ok: true, action: 'added' };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  let files: string[] = [];
  if (args.file) {
    files = [args.file];
  } else if (args.input) {
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (e.name.endsWith('.md')) files.push(full);
      }
    };
    walk(args.input);
  } else {
    console.error('Usage: format-body.ts --input <dir> | --file <path> [--force]');
    process.exit(1);
  }

  files.sort();
  console.log(`[format-body] ${files.length} files`);

  let added = 0, skipped = 0, failed = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    try {
      const r = processFile(f, !!args.force);
      if (r.action === 'added') added++;
      else if (r.ok) skipped++;
      else failed++;
      if ((i + 1) % 50 === 0 || i === files.length - 1) {
        console.log(`[${i + 1}/${files.length}] added=${added} skipped=${skipped} failed=${failed}`);
      }
    } catch (e) {
      failed++;
      console.error(`[${i + 1}/${files.length}] [fail] ${f}: ${(e as Error).message}`);
    }
  }
  console.log(`\n[format-body] done. added=${added} skipped=${skipped} failed=${failed}`);
}

main();
