#!/usr/bin/env bun
// strip-arabic.ts — Remove Arabic blockquote lines from translated Markdown
// archive files, leaving only the translation + YAML frontmatter.
//
// Used after running translate.ts on a bilingual (EN + Arabic-blockquote)
// archive when you want a clean translation-only version.
//
// Strategy:
//   - Parse the file with gray-matter (keep frontmatter as-is).
//   - In the body, drop every line that starts with `>` (blockquote).
//     In our archives, blockquotes are always the Arabic original; this
//     script would need adjusting if you ever store non-Arabic blockquotes.
//   - Collapse runs of 3+ blank lines into 1 blank line.
//   - Trim leading/trailing blank lines from the body.
//   - Optionally drop frontmatter fields that only make sense for the
//     bilingual version (title_original, section_original, author_arabic,
//     char_count_arabic). Pass --keep-originals to retain them.
//
// Usage:
//   bun run skills/web-scrap-archive/scripts/strip-arabic.ts \
//     --input archives/ali-bin-abi-thalib/works/nahj-al-balagha/khutbah/id
//
//   Or single file:
//   bun run skills/web-scrap-archive/scripts/strip-arabic.ts --file path.md
//
//   Keep original-language metadata fields:
//   ... --keep-originals

import * as fs from 'fs';
import * as path from 'path';
import matter from 'gray-matter';

interface Args {
  input?: string;
  file?: string;
  keepOriginals?: boolean;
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

// Strip undefined values (gray-matter can't dump them).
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

// Fields that only make sense in the bilingual version. Removed by default.
const ORIGINAL_FIELDS = [
  'title_original',
  'section_original',
  'author_arabic',
  'char_count_arabic',
];

// Decide whether a blockquote line should be stripped (removed) or kept.
//
// Strip:
//   - blockquotes whose content is Arabic-only (the original-language source
//     text — a sacred reference we remove from the translation-only version).
//   - empty blockquotes (`>` with nothing after).
//
// Keep:
//   - citation blockquotes: `> — ...` (em-dash prefix). These are source
//     attributions like "> — Nahj al-Balagha, Hikmah No. 1" and must survive
//     stripping because they are the citation that proves where the quote
//     came from.
//   - blockquotes that contain Latin text (the translated prose itself, which
//     in quote-collection files is stored as a blockquote).
function shouldStripBlockquote(line: string): boolean {
  const trimmed = line.trim();
  const content = trimmed.replace(/^>\s*/, '');
  if (!content) return true; // empty blockquote
  if (content.startsWith('—') || content.startsWith('--')) return false; // citation
  if (/[A-Za-z]/.test(content)) return false; // Latin (translated prose)
  return true; // Arabic-only (or other non-Latin) — strip
}

function processFile(filePath: string, keepOriginals: boolean): { ok: boolean; removedLines: number; error?: string } {
  const raw = fs.readFileSync(filePath, 'utf8');
  let parsed;
  try {
    parsed = matter(raw);
  } catch (e) {
    return { ok: false, removedLines: 0, error: `YAML parse: ${(e as Error).message}` };
  }

  const bodyLines = parsed.content.split('\n');
  const kept: string[] = [];
  let removed = 0;
  for (const line of bodyLines) {
    // Only blockquote lines are candidates for stripping.
    if (/^\s*>/.test(line) && shouldStripBlockquote(line)) {
      removed++;
      continue;
    }
    kept.push(line);
  }

  // Collapse 3+ consecutive blank lines into 1, and trim leading/trailing blanks.
  let newBody = kept.join('\n');
  newBody = newBody.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\n+$/, '\n');

  // Update frontmatter
  const fm: Record<string, any> = { ...(parsed.data || {}) };
  fm.arabic_stripped = true;
  fm.arabic_stripped_at = new Date().toISOString();
  if (!keepOriginals) {
    for (const f of ORIGINAL_FIELDS) delete fm[f];
  }

  const md = matter.stringify(newBody, stripU(fm));
  fs.writeFileSync(filePath, md, 'utf8');
  return { ok: true, removedLines: removed };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const keepOriginals = !!args.keepOriginals;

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
    console.error('Usage: strip-arabic.ts --input <dir> | --file <path> [--keep-originals]');
    process.exit(1);
  }

  files.sort();
  console.log(`[strip-arabic] ${files.length} files | keepOriginals=${keepOriginals}`);

  let ok = 0, failed = 0, totalRemoved = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    try {
      const r = processFile(f, keepOriginals);
      if (r.ok) {
        ok++;
        totalRemoved += r.removedLines;
        if ((i + 1) % 20 === 0 || i === files.length - 1) {
          console.log(`[${i + 1}/${files.length}] ${path.basename(f)} | removed ${r.removedLines}`);
        }
      } else {
        failed++;
        console.error(`[${i + 1}/${files.length}] [fail] ${f}: ${r.error}`);
      }
    } catch (e) {
      failed++;
      console.error(`[${i + 1}/${files.length}] [fail] ${f}: ${(e as Error).message}`);
    }
  }
  console.log(`\n[strip-arabic] done. ok=${ok} failed=${failed} | total blockquote lines removed=${totalRemoved}`);
}

main();
