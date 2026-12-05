// Shared types for the web-scrap-archive skill.

export type Block =
  | { kind: 'arabic'; text: string }
  | { kind: 'translation'; lang: string; text: string }
  | { kind: 'heading'; level: number; text: string; id?: string }
  | { kind: 'note'; text: string }
  | { kind: 'quote'; text: string; citation?: string };

export interface ScrapedEntry {
  title: string;
  titleOriginal?: string;
  slug: string;
  sectionOriginal?: string;
  blocks: Block[];
  entryNumber?: number;
  metaDescription?: string;
  // Year the work was originally published/written, when extractable from the
  // source page (e.g. WordPress "Arsip Tahun: YYYY" on gusdur.net). Used to
  // make per-file TTS source notes more specific.
  year?: number;
  // Bibliographic metadata from gusdur.net "Catatan Tulisan" widget:
  //   - firstPublishedIn: e.g. "Majalah Tempo No.49 Th.XII, 5 Februari 1983"
  //   - republishedIn: e.g. ["Tuhan Tidak Perlu Dibela (1999)", "Melawan Melalui Lelucon (2000)"]
  firstPublishedIn?: string;
  republishedIn?: string[];
}

export interface IndexEntry {
  url: string;
  number: number;
  title: string;
}

export interface Adapter {
  name: string;
  listEntries(html: string, baseUrl: string): IndexEntry[];
  parseEntry(html: string, url: string): ScrapedEntry;
}

// Frontmatter shape (Type A — full work)
export interface WorkFrontmatter {
  id: string;
  title: string;
  title_original?: string;
  slug: string;
  author: string;
  author_arabic?: string;
  author_role?: string;
  author_dates?: string;
  source_url: string;
  source_name: string;
  source_collector?: string;
  source_section?: string;
  source_publisher?: string;
  category: 'khutbah' | 'surat' | 'hikmah' | 'kitab' | 'pidato' | 'tulisan' | 'quote';
  language: string;
  language_original: string;
  topics: string[];
  scraped_at: string;
  scraper_version: string;
  content_hash: string;
  word_count: number;
  char_count_arabic?: number;
  entry_number?: number;
  section_original?: string;
  // Year the work was originally published/written (extracted from source
  // page when available, e.g. WordPress "Arsip Tahun"). Used by add-source-note
  // to produce per-file TTS notes with a concrete year instead of a range.
  year?: number;
  // Bibliographic metadata (gusdur.net "Catatan Tulisan" widget):
  first_published_in?: string;
  republished_in?: string[];
}

// Frontmatter shape (Type B — quote collection)
export interface QuotesFrontmatter {
  id: string;
  title: string;
  author: string;
  author_arabic?: string;
  language: string;
  language_original: string;
  aggregated_from: Array<{ source: string; url: string }>;
  quote_count: number;
  topics: string[];
  scraped_at: string;
  scraper_version: string;
  content_hash: string;
}

export interface ArchiveIndexEntry {
  id: string;
  path: string;
  type: 'work' | 'quotes';
  person: string;
  collection?: string;
  category?: string;
  title: string;
  author: string;
  source_url: string;
  language: string;
  content_hash: string;
  word_count: number;
  scraped_at: string;
}
