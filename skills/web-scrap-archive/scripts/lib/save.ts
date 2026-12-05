// Save scraped files to the archive folder structure + maintain _index.json registry.

import * as fs from 'fs';
import * as path from 'path';
import matter from 'gray-matter';
import type { ArchiveIndexEntry } from './types';
import { computeHash } from './to-markdown';

const ARCHIVES_ROOT = path.resolve(process.cwd(), 'archives');

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function workFilePath(personSlug: string, collectionSlug: string, category: string, entryNumber: number | undefined, slug: string): string {
  const numPart = entryNumber !== undefined ? String(entryNumber).padStart(3, '0') + '-' : '';
  const fname = `${numPart}${slugify(slug) || 'untitled'}.md`;
  return path.join(ARCHIVES_ROOT, personSlug, 'works', collectionSlug, category, fname);
}

export function quotesFilePath(personSlug: string, topic: string): string {
  return path.join(ARCHIVES_ROOT, personSlug, 'quotes', `${slugify(topic)}.md`);
}

export function saveFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

// Returns true if a file with same content_hash already exists in the same person folder.
export function findDuplicate(personSlug: string, contentHash: string): string | null {
  const personDir = path.join(ARCHIVES_ROOT, personSlug);
  if (!fs.existsSync(personDir)) return null;
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith('.md')) files.push(full);
    }
  };
  walk(personDir);
  for (const f of files) {
    try {
      const raw = fs.readFileSync(f, 'utf8');
      const { data } = matter(raw);
      if (data?.content_hash === contentHash) return f;
    } catch {
      // ignore parse errors
    }
  }
  return null;
}

export function verifyFile(filePath: string): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!fs.existsSync(filePath)) {
    return { ok: false, errors: ['file not found'] };
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  let parsed;
  try {
    parsed = matter(raw);
  } catch (e) {
    return { ok: false, errors: [`YAML parse error: ${(e as Error).message}`] };
  }
  const fm = parsed.data || {};
  const required = ['id', 'title', 'slug', 'author', 'source_url', 'category', 'language', 'content_hash', 'scraped_at'];
  for (const k of required) {
    if (!(k in fm) || fm[k] === undefined || fm[k] === '') {
      errors.push(`missing required field: ${k}`);
    }
  }
  if (fm.content_hash && typeof fm.content_hash === 'string') {
    // recompute
    const translationText = (parsed.content || '')
      .replace(/^>.*$/gm, '') // drop arabic blockquotes
      .replace(/^#+.*$/gm, '') // drop headings
      .trim();
    const recomputed = computeHash(translationText);
    if (recomputed !== fm.content_hash) {
      // soft warning only — block layout differs from raw text
      errors.push(`content_hash mismatch (stored=${fm.content_hash}, recomputed=${recomputed})`);
    }
  }
  if ((parsed.content || '').trim().length < 50) {
    errors.push('body content too short (<50 chars)');
  }
  return { ok: errors.length === 0, errors };
}

const INDEX_PATH = path.join(ARCHIVES_ROOT, '_index.json');

export function updateIndex(entry: ArchiveIndexEntry): void {
  let idx: ArchiveIndexEntry[] = [];
  if (fs.existsSync(INDEX_PATH)) {
    try {
      idx = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
    } catch {
      idx = [];
    }
  }
  // Replace existing entry with same id, else append
  idx = idx.filter((e) => e.id !== entry.id);
  idx.push(entry);
  idx.sort((a, b) => a.id.localeCompare(b.id));
  fs.mkdirSync(ARCHIVES_ROOT, { recursive: true });
  fs.writeFileSync(INDEX_PATH, JSON.stringify(idx, null, 2), 'utf8');
}

export function getArchivesRoot(): string {
  return ARCHIVES_ROOT;
}
