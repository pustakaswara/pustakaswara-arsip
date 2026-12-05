#!/usr/bin/env bun
// CLI entry point for the web-scrap-archive skill.
//
// Modes:
//   scrape.ts full   --url URL --adapter NAME --person SLUG --collection SLUG --category CAT [--entry-number N]
//   scrape.ts batch  --index-url URL --adapter NAME --person SLUG --collection SLUG --category CAT [--start N --end N] [--force]
//   scrape.ts quotes --person SLUG --topic TOPIC --urls URL1,URL2 [--adapter NAME]
//
// Run from project root: bun run skills/web-scrap-archive/scripts/scrape.ts <mode> ...

import * as fs from 'fs';
import * as path from 'path';
import { fetchHtml } from './lib/fetch';
import { buildWorkFile, buildQuotesFile, computeHash } from './lib/to-markdown';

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
import {
  workFilePath,
  quotesFilePath,
  saveFile,
  findDuplicate,
  verifyFile,
  updateIndex,
  getArchivesRoot,
} from './lib/save';
import type { Adapter, ArchiveIndexEntry } from './lib/types';
import { adapter as alIslamAdapter } from './adapters/al-islam-org';
import { adapter as gusdurNetAdapter } from './adapters/gusdur-net';

const ADAPTERS: Record<string, Adapter> = {
  'al-islam-org': alIslamAdapter,
  'gusdur-net': gusdurNetAdapter,
};

interface Args {
  _: string[];
  [k: string]: string | number | boolean | string[] | undefined;
}

function parseArgs(argv: string[]): Args {
  const out: Args = { _: [] };
  let i = 0;
  while (i < argv.length) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        out[key] = true;
        i++;
      } else if (key === 'urls' || key === 'topics') {
        out[key] = next.split(',').map((s) => s.trim()).filter(Boolean);
        i += 2;
      } else {
        out[key] = next;
        i += 2;
      }
    } else {
      out._.push(a);
      i++;
    }
  }
  return out;
}

function getAdapter(name: string | number | boolean | string[] | undefined): Adapter {
  const n = String(name || 'al-islam-org');
  const a = ADAPTERS[n];
  if (!a) throw new Error(`unknown adapter: ${n}. Available: ${Object.keys(ADAPTERS).join(', ')}`);
  return a;
}

async function modeFull(args: Args): Promise<void> {
  const url = String(args.url || '');
  if (!url) throw new Error('--url is required for full mode');
  const adapter = getAdapter(args.adapter);
  const person = String(args.person || '');
  const collection = String(args.collection || '');
  const category = String(args.category || 'khutbah') as any;
  if (!person || !collection) throw new Error('--person and --collection are required');

  console.log(`[full] fetching ${url}`);
  const html = await fetchHtml(url, {
    debug: Boolean(args.debug),
    debugDir: '/tmp/web-scrap-archive',
  });
  const entry = adapter.parseEntry(html, url);
  const built = buildWorkFile({
    entry,
    personSlug: person,
    collectionSlug: collection,
    category,
    author: String(args.author || 'Ali bin Abi Thalib'),
    authorArabic: args['author-arabic'] ? String(args['author-arabic']) : undefined,
    authorRole: String(args['author-role'] || ''),
    authorDates: String(args['author-dates'] || ''),
    sourceName: String(args['source-name'] || ''),
    sourceCollector: args['source-collector'] ? String(args['source-collector']) : undefined,
    sourceSection: String(args['source-section'] || ''),
    sourcePublisher: String(args['source-publisher'] || ''),
    languageOriginal: String(args['language-original'] || 'ar'),
    languageContent: String(args['language-content'] || ''),
    topics: args.topics as string[] | undefined,
  });
  // patch source_url
  built.frontmatter.source_url = url;

  // Re-render with patched source_url
  const matter = await import('gray-matter');
  const md = matter.stringify(built.body, stripUndefined(built.frontmatter) as unknown as Record<string, unknown>);

  const dup = findDuplicate(person, built.frontmatter.content_hash);
  if (dup && !args.force) {
    console.log(`[skip] duplicate content already at: ${dup}`);
    return;
  }

  const filePath = workFilePath(person, collection, category, entry.entryNumber, entry.slug);
  saveFile(filePath, md);
  const verify = verifyFile(filePath);
  console.log(`[saved] ${path.relative(getArchivesRoot(), path.dirname(path.dirname(path.dirname(filePath))))}/${path.basename(filePath)}`);
  console.log(`        blocks: ${entry.blocks.length} | words: ${built.frontmatter.word_count} | hash: ${built.frontmatter.content_hash}`);
  if (!verify.ok) {
    console.log(`[warn] verification issues: ${verify.errors.join('; ')}`);
  }

  const idxEntry: ArchiveIndexEntry = {
    id: built.frontmatter.id,
    path: path.relative(getArchivesRoot(), filePath),
    type: 'work',
    person,
    collection,
    category,
    title: built.frontmatter.title,
    author: built.frontmatter.author,
    source_url: url,
    language: built.frontmatter.language,
    content_hash: built.frontmatter.content_hash,
    word_count: built.frontmatter.word_count,
    scraped_at: built.frontmatter.scraped_at,
  };
  updateIndex(idxEntry);
  console.log('[index] _index.json updated');
}

async function modeBatch(args: Args): Promise<void> {
  const indexUrl = String(args['index-url'] || '');
  if (!indexUrl) throw new Error('--index-url is required for batch mode');
  const adapter = getAdapter(args.adapter);
  const person = String(args.person || '');
  const collection = String(args.collection || '');
  const category = String(args.category || 'khutbah') as any;
  if (!person || !collection) throw new Error('--person and --collection are required');

  const start = args.start !== undefined ? Number(args.start) : 1;
  const end = args.end !== undefined ? Number(args.end) : Infinity;

  console.log(`[batch] fetching index ${indexUrl}`);
  const html = await fetchHtml(indexUrl, { debug: Boolean(args.debug), debugDir: '/tmp/web-scrap-archive' });
  const entries = adapter.listEntries(html, indexUrl);
  console.log(`[batch] found ${entries.length} entries; range ${start}-${end === Infinity ? 'end' : end}`);

  let ok = 0, skipped = 0, failed = 0;
  for (const e of entries) {
    if (e.number < start || e.number > end) continue;
    try {
      console.log(`\n[batch] #${e.number} ${e.title.slice(0, 70)}`);
      const pageHtml = await fetchHtml(e.url);
      const entry = adapter.parseEntry(pageHtml, e.url);
      const built = buildWorkFile({
        entry,
        personSlug: person,
        collectionSlug: collection,
        category,
        author: String(args.author || 'Ali bin Abi Thalib'),
        authorArabic: args['author-arabic'] ? String(args['author-arabic']) : undefined,
        authorRole: String(args['author-role'] || ''),
        authorDates: String(args['author-dates'] || ''),
        sourceName: String(args['source-name'] || ''),
        sourceCollector: args['source-collector'] ? String(args['source-collector']) : undefined,
        sourceSection: String(args['source-section'] || ''),
        sourcePublisher: String(args['source-publisher'] || ''),
        languageOriginal: String(args['language-original'] || 'ar'),
        languageContent: String(args['language-content'] || ''),
        topics: args.topics as string[] | undefined,
      });
      built.frontmatter.source_url = e.url;
      const matter = await import('gray-matter');
      const md = matter.stringify(built.body, stripUndefined(built.frontmatter) as unknown as Record<string, unknown>);

      const dup = findDuplicate(person, built.frontmatter.content_hash);
      if (dup && !args.force) {
        console.log(`  [skip] duplicate of ${path.relative(getArchivesRoot(), dup)}`);
        skipped++;
        continue;
      }
      const filePath = workFilePath(person, collection, category, entry.entryNumber, entry.slug);
      saveFile(filePath, md);
      console.log(`  [saved] ${path.basename(filePath)} | blocks=${entry.blocks.length} words=${built.frontmatter.word_count}`);
      ok++;
      const idxEntry: ArchiveIndexEntry = {
        id: built.frontmatter.id,
        path: path.relative(getArchivesRoot(), filePath),
        type: 'work',
        person,
        collection,
        category,
        title: built.frontmatter.title,
        author: built.frontmatter.author,
        source_url: e.url,
        language: built.frontmatter.language,
        content_hash: built.frontmatter.content_hash,
        word_count: built.frontmatter.word_count,
        scraped_at: built.frontmatter.scraped_at,
      };
      updateIndex(idxEntry);
    } catch (err) {
      console.log(`  [fail] ${(err as Error).message}`);
      failed++;
    }
  }
  console.log(`\n[batch] done. saved=${ok} skipped=${skipped} failed=${failed}`);
}

async function modeQuotes(args: Args): Promise<void> {
  const person = String(args.person || '');
  const topic = String(args.topic || '');
  const urls = (args.urls as string[] | undefined) || [];
  if (!person || !topic || urls.length === 0) {
    throw new Error('--person, --topic, --urls are required for quotes mode');
  }
  const adapter = getAdapter(args.adapter);

  const allQuotes: Array<{ text: string; citation?: string; arabic?: string }> = [];
  const aggregatedFrom: Array<{ source: string; url: string }> = [];

  for (const url of urls) {
    console.log(`[quotes] fetching ${url}`);
    const html = await fetchHtml(url);
    const entry = adapter.parseEntry(html, url);
    // Short name for citation (avoid dumping the full long title into every quote)
    const sourceShort =
      String(args['source-name'] || '') ||
      entry.title.split('(')[0].split(':')[0].trim().slice(0, 60) ||
      'Nahj al-Balagha';
    // Extract short arabic-translation pairs as quotes
    let pendingArabic: string | undefined;
    let quoteIdx = 0;
    for (const b of entry.blocks) {
      if (b.kind === 'arabic') {
        pendingArabic = b.text;
      } else if (b.kind === 'translation') {
        // Treat short translations (<= 300 chars) as quotes
        if (b.text.length <= 300) {
          quoteIdx++;
          allQuotes.push({
            text: b.text,
            arabic: pendingArabic,
            citation: `${sourceShort}, Hikmah No. ${quoteIdx}`,
          });
        }
        pendingArabic = undefined;
      }
    }
    aggregatedFrom.push({ source: sourceShort, url });
  }

  const built = buildQuotesFile({
    personSlug: person,
    topic,
    author: String(args.author || 'Ali bin Abi Thalib'),
    authorArabic: String(args['author-arabic'] || 'علي بن أبي طالب'),
    languageOriginal: 'ar',
    aggregatedFrom,
    quotes: allQuotes,
  });

  const filePath = quotesFilePath(person, topic);
  saveFile(filePath, built.content);
  console.log(`[saved] ${path.relative(getArchivesRoot(), filePath)} | quotes=${allQuotes.length}`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const mode = args._[0];
  if (!mode) {
    console.error('Usage: scrape.ts <full|batch|quotes> [options]');
    process.exit(1);
  }
  try {
    if (mode === 'full') await modeFull(args);
    else if (mode === 'batch') await modeBatch(args);
    else if (mode === 'quotes') await modeQuotes(args);
    else throw new Error(`unknown mode: ${mode}. Use full|batch|quotes`);
  } catch (e) {
    console.error(`[error] ${(e as Error).message}`);
    process.exit(1);
  }
}

main();
