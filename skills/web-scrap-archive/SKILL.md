---
name: web-scrap-archive
description: Scrape web pages containing works/quotes of notable figures (Imam Ali, Gus Dur, etc.) and save them as clean Markdown archives with structured YAML frontmatter. Use this skill whenever the user wants to archive, scrape, or collect karya/kata-kata/tulisan/khutbah/surat/hikmah from web sources into a tidy .md library. Triggers on phrases like "scrap web", "arsip md", "kumpulkan karya", "ambil konten web jadi markdown", "archive speeches", "save as markdown with metadata".
---

# Web Scrap Archive

Scrape web content (works/quotes of notable figures) and save as clean Markdown files
with structured YAML frontmatter. Designed for building a long-term personal archive.

## Output Types

The skill produces two kinds of `.md` files:

### Type A — Full Work (one file = one complete work)
A single khutbah, letter, speech, or essay in its entirety. Both the original text
(Arabic where available) and the source-language translation are kept side by side.

### Type B — Quote Collection (one file = many cited quotes)
An aggregation of short quotes/sayings, each followed by an inline citation
to its source. Useful for hikmah, aphorisms, proverbs.

## YAML Frontmatter Schema

Every output file begins with YAML frontmatter. Required fields:

```yaml
---
# Identity
id: ali-nahjul-balagha-khutbah-001          # stable unique id, slug-style
title: "Sermon 1: Praise is due to Allah..."  # human-readable title (source lang)
title_original: "خطبة الأولى"                 # original-language title if available
slug: sermon-1-praise-due-allah              # url slug from source (for traceability)

# Authorship
author: "Ali bin Abi Thalib"
author_arabic: "علي بن أبي طالب"
author_role: "Khalifah ke-4 / Imam ke-1 Syiah"
author_dates: "599-661 CE"

# Source
source_url: "https://www.al-islam.org/..."   # exact page scraped
source_name: "Nahj al-Balagha"
source_collector: "Syarif ar-Radhi"          # compiler of the original collection, if any
source_section: "Part 1 - Sermons"           # book/section within source
source_publisher: "al-islam.org"

# Classification
category: khutbah                            # khutbah | surat | hikmah | kitab | pidato | tulisan | quote
language: en                                 # primary content language of THIS file
language_original: ar                        # original language of the work
topics: [tauhid, akidah, penciptaan]         # lowercase topic tags

# Archive metadata
scraped_at: 2024-01-15T10:30:00+07:00        # ISO timestamp of scrape
scraper_version: "1.0"
content_hash: sha256:abc123...               # hash of normalized content for dedup
word_count: 1234                             # word count of primary content
char_count_arabic: 5678                       # char count of Arabic original (if present)

# Type A only:
entry_number: 1                              # position in source (e.g. sermon #1)
section_original: "ومن خطبة له (عليه السلام)" # original-language section heading

# Type B only:
quote_count: 125
aggregated_from:                             # list of sources aggregated
  - source: "Nahj al-Balagha"
    url: "https://..."
  - source: "Ghurar al-Hikam"
    url: "https://..."
---

# Markdown content...
```

## Folder Structure

```
archives/
  <person-slug>/
    works/                                   # Type A files
      <collection-slug>/
        <category>/                          # khutbah | surat | hikmah | pidato | tulisan
          <NNN>-<slug>.md
    quotes/                                  # Type B files
      <topic>.md
  _index.json                                # auto-generated registry of all files
```

Example:
```
archives/
  ali-bin-abi-thalib/
    works/nahj-al-balagha/khutbah/001-praise-due-allah.md
    works/nahj-al-balagha/surat/001-preface.md
    works/nahj-al-balagha/hikmah/001-qawl.md
    quotes/hikmah.md
  gus-dur/
    works/pidato/1999-xxx.md
    quotes/nasionalisme.md
```

## Modes of Operation

### Mode "full" (Type A)
Scrape a single URL containing one complete work, produce one `.md` file.

```bash
bun run skills/web-scrap-archive/scripts/scrape.ts full \
  --url "https://www.al-islam.org/nahjul-balagha-part-1-sermons/sermon-1-praise-due-allah-whose-worth-cannot-be-described" \
  --adapter al-islam-org \
  --person "ali-bin-abi-thalib" \
  --collection "nahj-al-balagha" \
  --category khutbah \
  --entry-number 1
```

### Mode "quotes" (Type B)
Scrape one or multiple URLs, extract short quotes, aggregate into one `.md` file.
If the target file exists, append to it (with dedup by content_hash).

```bash
bun run skills/web-scrap-archive/scripts/scrape.ts quotes \
  --person "ali-bin-abi-thalib" \
  --topic hikmah \
  --urls "url1,url2,url3"
```

### Mode "batch"
Scrape all entries from a source index page (e.g. all 240 sermons).

```bash
bun run skills/web-scrap-archive/scripts/scrape.ts batch \
  --index-url "https://www.al-islam.org/nahjul-balagha-part-1-sermons" \
  --adapter al-islam-org \
  --person "ali-bin-abi-thalib" \
  --collection "nahj-al-balagha" \
  --category khutbah \
  --start 1 --end 3            # optional range for testing
```

## Adapters

Each source site needs an adapter that knows its DOM structure. Adapters live in
`scripts/adapters/`. Each adapter exports:

```typescript
export interface ScrapedEntry {
  title: string;
  titleOriginal?: string;
  slug: string;
  sectionOriginal?: string;
  blocks: Block[];              // ordered content blocks
  entryNumber?: number;
  metaDescription?: string;
}
export type Block =
  | { kind: 'arabic'; text: string }
  | { kind: 'translation'; lang: string; text: string }
  | { kind: 'heading'; level: number; text: string; id?: string }
  | { kind: 'note'; text: string }
  | { kind: 'quote'; text: string; citation?: string };

export const adapter = {
  name: 'al-islam-org',
  // List all entry URLs from an index page
  listEntries(html: string, baseUrl: string): { url: string; number: number; title: string }[],
  // Parse a single entry page into ScrapedEntry
  parseEntry(html: string, url: string): ScrapedEntry,
};
```

To add a new source: create `scripts/adapters/<name>.ts` exporting the same shape.

## Deduplication

- Each file's `content_hash` = sha256 of normalized primary content (lowercased, whitespace-collapsed).
- Before saving, the skill checks if a file with the same `content_hash` exists in the target folder.
- If exists and `--force` not set: skip and log "already archived".
- If exists with different filename: log conflict, keep both, flag in `_index.json`.

## Dependencies

Run once in project root:
```bash
bun add cheerio turndown gray-matter
```

All scripts use TypeScript + bun (no compilation needed). Run from project root.

## Verification Checklist

After scraping, the skill auto-verifies each output file:
1. YAML frontmatter parses without error
2. All required fields present
3. `content_hash` matches recomputed hash
4. `word_count` matches actual content
5. File is non-empty (>= 50 chars of body content)

Failures are logged but do not block other files.

## Notes

- Always use a real browser User-Agent to avoid blocks.
- Rate-limit: 1 request per 800ms between pages (be polite to al-islam.org).
- Save raw HTML to `/tmp/web-scrap-archive/<slug>.html` for debugging if `--debug` flag set.
- The skill is read-only to source sites; it never submits forms or interacts.
