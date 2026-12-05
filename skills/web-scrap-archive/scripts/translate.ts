#!/usr/bin/env bun
// translate.ts — Translate Markdown archive files from EN to ID using Google
// Translate's free "dict-chrome-ex" endpoint (clients5.google.com).
//
// Strategy (kept simple per request):
//   - Copy the existing EN .md file (which already contains EN paragraphs +
//     Arabic blockquotes side by side).
//   - Translate only the English parts to Indonesian.
//   - Leave Arabic blockquotes (> ...) untouched — they are the original
//     source text and a sacred reference, not something to machine-translate.
//   - Leave YAML frontmatter mostly intact; only flip language to "id" and
//     add translated_from + translation_method + translated_at.
//   - Save to an `id/` subfolder beside the original category folder.
//
// The endpoint:
//   GET https://clients5.google.com/translate_a/t?client=dict-chrome-ex
//       &sl=en&tl=id&q=<URL-encoded text>
//   Returns: ["translated text"]  (JSON array, single string element)
//
// Limits:
//   - GET URL must stay under ~2000 chars; we chunk to <= 1800 chars of text.
//   - Polite rate-limit: ~1 request per 400ms per host.
//   - Cache by sha256(text) so reruns are cheap and resumable.
//
// Usage:
//   bun run skills/web-scrap-archive/scripts/translate.ts \
//     --input archives/ali-bin-abi-thalib/works/nahj-al-balagha \
//     --from en --to id
//
//   Or single file:
//   bun run skills/web-scrap-archive/scripts/translate.ts \
//     --file archives/.../khutbah/001-...md --from en --to id

import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import matter from 'gray-matter';

const execFileP = promisify(execFile);

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const ENDPOINT = 'https://clients5.google.com/translate_a/t';
const CLIENT = 'dict-chrome-ex';
const MAX_CHUNK_CHARS = 1800;
// Rate limit per worker. Multiple workers run in parallel (each its own process)
// so the effective global rate is MIN_INTERVAL_MS / num_workers.
const MIN_INTERVAL_MS = parseInt(process.env.TRANSLATE_INTERVAL_MS || '250', 10);
const CACHE_PATH = process.env.TRANSLATE_CACHE || '/tmp/web-scrap-archive-translate-cache.json';
let lastRequestTs = 0;

interface Args {
  input?: string;
  file?: string;
  from?: string;
  to?: string;
  force?: boolean;
  shardIndex?: number;
  shardTotal?: number;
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

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function loadCache(): Record<string, string> {
  if (fs.existsSync(CACHE_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
    } catch {
      return {};
    }
  }
  return {};
}

function saveCache(cache: Record<string, string>): void {
  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache), 'utf8');
}

function hashKey(text: string, from: string, to: string): string {
  return crypto.createHash('sha256').update(`${from}:${to}:${text}`).digest('hex').slice(0, 24);
}

// Call the GTX clients5 endpoint via curl (Node fetch gets TLS-fingerprinted).
async function translateChunk(text: string, from: string, to: string): Promise<string> {
  const wait = MIN_INTERVAL_MS - (Date.now() - lastRequestTs);
  if (wait > 0) await sleep(wait);

  let lastErr: Error | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const url = `${ENDPOINT}?client=${CLIENT}&sl=${from}&tl=${to}&q=${encodeURIComponent(text)}`;
      const { stdout } = await execFileP(
        'curl',
        ['-sSL', '--max-time', '20', '-A', UA, '-H', 'Accept: application/json,*/*;q=0.8', url],
        { maxBuffer: 10 * 1024 * 1024 }
      );
      lastRequestTs = Date.now();
      if (!stdout) throw new Error('empty response');
      // Response is a JSON array: ["translated text"]  (sometimes with extra elements)
      let parsed: any;
      try {
        parsed = JSON.parse(stdout);
      } catch {
        // GTX occasionally returns malformed JSON for tricky inputs; fall back to raw.
        return stdout.trim();
      }
      if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
        return parsed[0];
      }
      if (typeof parsed === 'string') return parsed;
      throw new Error('unexpected response shape: ' + stdout.slice(0, 200));
    } catch (err) {
      lastErr = err as Error;
      await sleep(800 * attempt);
    }
  }
  throw new Error(`translateChunk failed after 3 attempts: ${lastErr?.message}`);
}

async function translateWithCache(text: string, from: string, to: string, cache: Record<string, string>): Promise<string> {
  const key = hashKey(text, from, to);
  if (cache[key] !== undefined) return cache[key];
  const result = await translateChunk(text, from, to);
  cache[key] = result;
  return result;
}

// Decide whether a body line should be sent to the translator.
//
// Keep untouched (do NOT translate):
//   - empty lines
//   - horizontal rules (---)
//   - HTML tags / raw HTML
//   - lines that are purely non-Latin (Arabic-only) — extra safety
//   - blockquote citations: `> — ...` (em-dash prefix). These are source
//     attributions like "> — Nahj al-Balagha, Hikmah No. 1" and must stay
//     verbatim in every language.
//   - blockquotes that are Arabic-only (the original-language source text,
//     a sacred reference in our archives).
//
// Translate:
//   - headings (# .. ######)
//   - regular paragraphs
//   - italic notes (*...*)  — these are English intro notes
//   - blockquotes that contain Latin text AND are not citations. These appear
//     in quote-collection files where the English translation itself is stored
//     as a blockquote (e.g. "> 1. Amir al-mu'minin said: ..."). The line is
//     still prefixed with `>` in the source so we keep it as a blockquote in
//     the output by translating only the prose after the `>`.
function shouldTranslate(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (trimmed === '---') return false; // horizontal rule / separator
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) return false; // raw HTML tag

  if (trimmed.startsWith('>')) {
    const content = trimmed.replace(/^>\s*/, '');
    // Citation (em-dash or "--" prefix) — keep verbatim
    if (content.startsWith('—') || content.startsWith('--')) return false;
    // Arabic-only blockquote (no Latin letters) — keep verbatim
    if (!/[A-Za-z]/.test(content)) return false;
    // Latin blockquote → translate (used in quotes files)
    return true;
  }

  // Non-blockquote line that is Arabic-only (rare in our archives) — keep
  const hasLatin = /[A-Za-z]/.test(trimmed);
  if (!hasLatin) return false;
  return true;
}

// Group consecutive translatable lines into chunks <= MAX_CHUNK_CHARS,
// preserving paragraph breaks (\n\n) so the translator sees structure.
function chunkBody(body: string): string[] {
  const lines = body.split('\n');
  const chunks: string[] = [];
  let current: string[] = [];
  let currentLen = 0;

  const flush = () => {
    if (current.length > 0) {
      chunks.push(current.join('\n'));
      current = [];
      currentLen = 0;
    }
  };

  for (const line of lines) {
    if (shouldTranslate(line)) {
      const addition = line.length + 1; // +1 for the \n join
      if (currentLen + addition > MAX_CHUNK_CHARS && current.length > 0) {
        flush();
      }
      current.push(line);
      currentLen += addition;
    } else {
      // Non-translatable line acts as a hard boundary — flush current chunk,
      // then emit this line as its own "passthrough" chunk.
      flush();
      chunks.push(`\u0000PASSTHROUGH\u0000${line}`); // marker for reassembly
    }
  }
  flush();
  return chunks;
}

// Reassemble translated chunks back into the body, restoring passthrough lines.
function reassemble(chunks: string[], translations: string[]): string {
  const out: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const trans = translations[i];
    if (chunk.startsWith('\u0000PASSTHROUGH\u0000')) {
      out.push(chunk.slice('\u0000PASSTHROUGH\u0000'.length));
    } else {
      out.push(trans);
    }
  }
  return out.join('\n');
}

async function translateFile(
  filePath: string,
  from: string,
  to: string,
  cache: Record<string, string>,
  force: boolean
): Promise<{ ok: boolean; outPath: string; chunks: number; error?: string }> {
  // Output: parallel `id/` subfolder. e.g. .../khutbah/001-x.md -> .../khutbah/id/001-x.md
  const dir = path.dirname(filePath);
  const outDir = path.join(dir, to);
  const outPath = path.join(outDir, path.basename(filePath));

  if (fs.existsSync(outPath) && !force) {
    return { ok: true, outPath, chunks: 0 };
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  let parsed;
  try {
    parsed = matter(raw);
  } catch (e) {
    return { ok: false, outPath, chunks: 0, error: `YAML parse: ${(e as Error).message}` };
  }

  const body = parsed.content;
  const chunks = chunkBody(body);
  const translations: string[] = [];

  for (let ci = 0; ci < chunks.length; ci++) {
    const chunk = chunks[ci];
    if (chunk.startsWith('\u0000PASSTHROUGH\u0000')) {
      translations.push(chunk); // passthrough — reassemble handles the marker
      continue;
    }
    try {
      const t = await translateWithCache(chunk, from, to, cache);
      translations.push(t);
    } catch (e) {
      // On failure, keep the original English chunk so the file is still complete.
      translations.push(chunk);
      console.error(`  [warn] chunk failed, kept original: ${(e as Error).message}`);
    }
    // Progress log every 50 chunks (helps when translating large single files).
    // Also persist cache mid-run so progress survives a crash.
    if ((ci + 1) % 50 === 0) {
      console.log(`  [progress] ${ci + 1}/${chunks.length} chunks | cache size=${Object.keys(cache).length}`);
      try { fs.writeFileSync(CACHE_PATH, JSON.stringify(cache), 'utf8'); } catch {}
    }
  }

  const newBody = reassemble(chunks, translations);

  // Update frontmatter: language, translated_from, translation_method, translated_at
  const fm: Record<string, any> = { ...(parsed.data || {}) };
  fm.language = to;
  fm.translated_from = from;
  fm.translation_method = 'google-translate-free (clients5)';
  fm.translated_at = new Date().toISOString();
  // Preserve original content_hash so we can cross-reference EN/ID versions.

  // Strip undefined values (gray-matter can't dump them)
  const stripU = (obj: any): any => {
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
  };

  const md = matter.stringify(newBody, stripU(fm));
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outPath, md, 'utf8');

  return { ok: true, outPath, chunks: chunks.length };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const from = args.from || 'en';
  const to = args.to || 'id';

  let files: string[] = [];
  if (args.file) {
    files = [args.file];
  } else if (args.input) {
    // Walk directory for .md files, excluding the id/ subfolder to avoid double-translation
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === to) continue; // skip existing translation output folder
          walk(full);
        } else if (e.name.endsWith('.md')) {
          files.push(full);
        }
      }
    };
    walk(args.input);
  } else {
    console.error('Usage: translate.ts --input <dir> | --file <path> [--from en] [--to id] [--force]');
    process.exit(1);
  }

  files.sort();

  // Sharding: when running N parallel workers, each takes every Nth file
  // starting at its index. This lets us run 4 processes side by side, each
  // with its own cache, cutting wall-clock time by ~N.
  const shardTotal = parseInt(String(args.shardTotal ?? '1'), 10) || 1;
  const shardIndex = parseInt(String(args.shardIndex ?? '0'), 10) || 0;
  if (shardTotal > 1) {
    files = files.filter((_, i) => i % shardTotal === shardIndex);
  }

  console.log(`[translate] worker ${shardIndex}/${shardTotal} | ${files.length} files | ${from} -> ${to}`);

  const cache = loadCache();
  let ok = 0, skipped = 0, failed = 0;
  let cacheHits = 0, totalChunks = 0;

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const rel = path.relative(args.input || path.dirname(f), f);
    try {
      const before = Object.keys(cache).length;
      const r = await translateFile(f, from, to, cache, !!args.force);
      const newHits = Object.keys(cache).length - before;
      cacheHits += Math.max(0, newHits === 0 ? r.chunks : 0); // approx
      if (r.chunks === 0) {
        skipped++;
        console.log(`[${i + 1}/${files.length}] [skip-exists] ${rel}`);
      } else {
        ok++;
        totalChunks += r.chunks;
        console.log(`[${i + 1}/${files.length}] [ok] ${rel} | chunks=${r.chunks}`);
      }
      // Save cache every 5 files (cheap insurance against crashes)
      if ((i + 1) % 5 === 0) saveCache(cache);
    } catch (e) {
      failed++;
      console.error(`[${i + 1}/${files.length}] [fail] ${rel}: ${(e as Error).message}`);
    }
  }

  saveCache(cache);
  console.log(`\n[translate] done. ok=${ok} skipped=${skipped} failed=${failed} | total chunks=${totalChunks} | cache size=${Object.keys(cache).length}`);
}

main();
