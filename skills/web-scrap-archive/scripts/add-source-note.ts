#!/usr/bin/env bun
// add-source-note.ts — Insert a short source + year note at the top of the
// Markdown body (above the content), so text-to-speech engines read it aloud
// as part of the spoken text. The note lives OUTSIDE the YAML frontmatter by
// design — TTS engines skip YAML, so putting it in the body is what makes it
// audible.
//
// The note is auto-detected from the file's frontmatter (source_name +
// source_collector + category). You can override with --note "..." per run.
//
// Idempotent: skips files that already have tts_source_note: true in their
// frontmatter, unless --force is passed.
//
// Usage:
//   bun run skills/web-scrap-archive/scripts/add-source-note.ts \
//     --input archives/ali-bin-abi-thalib/works/nahj-al-balagha/khutbah/id
//
//   bun run skills/web-scrap-archive/scripts/add-source-note.ts \
//     --file path.md --note "Custom note sentence."

import * as fs from 'fs';
import * as path from 'path';
import matter from 'gray-matter';

interface Args {
  input?: string;
  file?: string;
  note?: string;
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

// Default notes per known source × category. Each note carries BOTH time
// periods the user asked for:
//   1. When Ali bin Abi Thalib said/wrote the work — using his caliphate
//      period (35-40 AH / 656-661 CE) as the default. This is historically
//      accurate: the vast majority of his sermons, letters, and sayings in
//      Nahj al-Balagha date from his time as the 4th Caliph. (A small number
//      may predate his caliphate, but using the caliphate window is far more
//      accurate than the misleading "abad ke-1 Hijriah" which covers the
//      Prophet's lifetime, when Ali was not yet producing these works.)
//   2. When Syarif ar-Radhi compiled Nahj al-Balagha (completed Rajab 400 AH
//      / ~1010 CE; ar-Radhi lived 970-1015 CE / 359-406 AH).
// Both periods include Hijri year, Masehi year, and abad (century).
const DEFAULT_NOTES: Record<string, Record<string, string>> = {
  'Nahj al-Balagha': {
    khutbah: 'Khutbah ini disampaikan oleh Ali bin Abi Thalib pada masa kekhalifahannya sebagai Khalifah ke-4, yaitu tahun 35 sampai 40 Hijriah atau 656 sampai 661 Masehi, abad ke-7 Masehi atau pertengahan abad ke-1 Hijriah, kemudian dikumpulkan oleh Syarif ar-Radhi dalam kitab Nahj al-Balagha yang diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi, pada akhir abad ke-4 Hijriah atau abad ke-10 hingga ke-11 Masehi.',
    surat: 'Surat ini ditulis oleh Ali bin Abi Thalib pada masa kekhalifahannya sebagai Khalifah ke-4, yaitu tahun 35 sampai 40 Hijriah atau 656 sampai 661 Masehi, abad ke-7 Masehi atau pertengahan abad ke-1 Hijriah, kemudian dikumpulkan oleh Syarif ar-Radhi dalam kitab Nahj al-Balagha yang diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi, pada akhir abad ke-4 Hijriah atau abad ke-10 hingga ke-11 Masehi.',
    hikmah: 'Hikmah ini diucapkan oleh Ali bin Abi Thalib pada masa kekhalifahannya sebagai Khalifah ke-4, yaitu tahun 35 sampai 40 Hijriah atau 656 sampai 661 Masehi, abad ke-7 Masehi atau pertengahan abad ke-1 Hijriah, kemudian dikumpulkan oleh Syarif ar-Radhi dalam kitab Nahj al-Balagha yang diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi, pada akhir abad ke-4 Hijriah atau abad ke-10 hingga ke-11 Masehi.',
    quotes: 'Kumpulan kutipan ini diucapkan oleh Ali bin Abi Thalib pada masa kekhalifahannya sebagai Khalifah ke-4, yaitu tahun 35 sampai 40 Hijriah atau 656 sampai 661 Masehi, abad ke-7 Masehi atau pertengahan abad ke-1 Hijriah, kemudian dikumpulkan oleh Syarif ar-Radhi dalam kitab Nahj al-Balagha yang diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi, pada akhir abad ke-4 Hijriah atau abad ke-10 hingga ke-11 Masehi.',
    default: 'Karya ini berasal dari Ali bin Abi Thalib pada masa kekhalifahannya sebagai Khalifah ke-4, yaitu tahun 35 sampai 40 Hijriah atau 656 sampai 661 Masehi, abad ke-7 Masehi atau pertengahan abad ke-1 Hijriah, kemudian dikumpulkan oleh Syarif ar-Radhi dalam kitab Nahj al-Balagha yang diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi, pada akhir abad ke-4 Hijriah atau abad ke-10 hingga ke-11 Masehi.',
  },
  // Gus Dur (Abdurrahman Wahid) — karya asli Indonesia, sudah bahasa Indonesia.
  // Tidak ada kitab induk seperti Nahj al-Balagha; sumber langsung adalah
  // arsip online gusdur.net yang dikelola yayasan.
  // Catatan dibuat dinamis: jika frontmatter punya field `year` (tahun artikel
  // dari "Arsip Tahun: YYYY" di sumber), note menyebut tahun konkret; kalau
  // tidak, fallback ke periode kepresidenan singkat. Dijaga ringkas — satu
  // kalimat saja — karena Gus Dur tokoh modern Indonesia, tidak perlu
  // konteks Hijriah/abad seperti Ali bin Abi Thalib.
  'GusDur.Net': {
    artikel: '__DYNAMIC__',   // diisi oleh pickNoteGusDur() per-file
    wawancara: '__DYNAMIC__',
    transkrip: '__DYNAMIC__',
    pidato: '__DYNAMIC__',
    default: '__DYNAMIC__',
  },
};

// Bangun note Gus Dur per-file berdasarkan frontmatter (year + first_published_in
// jika ada). Tetap ringkas — 1 kalimat, maksimal 2 jika ada sumber publikasi.
//
// Penting untuk TTS: hindari singkatan "M" atau "H" sendirian (dibaca sebagai
// huruf "em"/"ha" oleh TTS, bukan "Masehi"/"Hijriah"). Selalu tulis lengkap
// "Masehi". Untuk rentang tahun, gunakan "sampai" bukan tanda hubung.
function pickNoteGusDur(fm: Record<string, any>, category: string): string {
  const year = typeof fm.year === 'number' ? fm.year : undefined;
  const firstPub = typeof fm.first_published_in === 'string' && fm.first_published_in.trim()
    ? fm.first_published_in.trim()
    : undefined;
  // Pilih subjek sesuai kategori
  const subject: Record<string, string> = {
    artikel: 'Tulisan',
    wawancara: 'Wawancara',
    transkrip: 'Transkrip lisan',
    pidato: 'Pidato',
  };
  const noun = subject[category] || 'Karya';

  // Bangun kalimat utama.
  // Periode kepresidenan ditulis "1999 sampai 2001 Masehi" (bukan "1999-2001 M")
  // supaya TTS membacanya sebagai kata, bukan huruf lepas.
  let main: string;
  if (year) {
    main = `${noun} tahun ${year} Masehi ini ditulis oleh K.H. Abdurrahman Wahid (Gus Dur), Presiden RI ke-4 dari tahun 1999 sampai 2001 Masehi, dari arsip GusDur.Net.`;
  } else {
    main = `${noun} ini ditulis oleh K.H. Abdurrahman Wahid (Gus Dur), Presiden RI ke-4 dari tahun 1999 sampai 2001 Masehi, dari arsip GusDur.Net.`;
  }

  // Tambah info sumber publikasi pertama kalau ada (klausa tambahan, tetap 1 kalimat)
  if (firstPub) {
    main = main.replace(/\.$/, `, pertama kali dimuat di ${firstPub}.`);
  }

  return main;
}

// Previous note versions that this script may have written. Used to make
// re-runs idempotent: we strip any of these from the start of the body before
// prepending the new note, so --force never produces duplicate notes.
const LEGACY_NOTES_TO_STRIP: string[] = [
  // v1 (century only, no Ali period)
  'Khutbah ini berasal dari kitab Nahj al-Balagha, yang dikumpulkan oleh Syarif ar-Radhi pada abad ke-10 Masehi.',
  'Surat ini berasal dari kitab Nahj al-Balagha, yang dikumpulkan oleh Syarif ar-Radhi pada abad ke-10 Masehi.',
  'Hikmah ini berasal dari kitab Nahj al-Balagha, yang dikumpulkan oleh Syarif ar-Radhi pada abad ke-10 Masehi.',
  'Karya ini berasal dari kitab Nahj al-Balagha, yang dikumpulkan oleh Syarif ar-Radhi pada abad ke-10 Masehi.',
  'Kumpulan kutipan ini berasal dari kitab Nahj al-Balagha, yang dikumpulkan oleh Syarif ar-Radhi pada abad ke-10 Masehi.',
  // v2 (year only, no Ali period)
  'Khutbah ini berasal dari kitab Nahj al-Balagha, yang dikumpulkan oleh Syarif ar-Radhi, diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi.',
  'Surat ini berasal dari kitab Nahj al-Balagha, yang dikumpulkan oleh Syarif ar-Radhi, diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi.',
  'Hikmah ini berasal dari kitab Nahj al-Balagha, yang dikumpulkan oleh Syarif ar-Radhi, diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi.',
  'Kumpulan kutipan ini berasal dari kitab Nahj al-Balagha, yang dikumpulkan oleh Syarif ar-Radhi, diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi.',
  'Karya ini berasal dari kitab Nahj al-Balagha, yang dikumpulkan oleh Syarif ar-Radhi, diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi.',
  // v3 (had Ali period but misleading "abad ke-1 Hijriah" without caliphate context)
  'Khutbah ini disampaikan oleh Ali bin Abi Thalib pada abad ke-7 Masehi atau abad ke-1 Hijriah, kemudian dikumpulkan oleh Syarif ar-Radhi dalam kitab Nahj al-Balagha yang diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi, pada akhir abad ke-4 Hijriah atau abad ke-10 hingga ke-11 Masehi.',
  'Surat ini ditulis oleh Ali bin Abi Thalib pada abad ke-7 Masehi atau abad ke-1 Hijriah, kemudian dikumpulkan oleh Syarif ar-Radhi dalam kitab Nahj al-Balagha yang diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi, pada akhir abad ke-4 Hijriah atau abad ke-10 hingga ke-11 Masehi.',
  'Hikmah ini diucapkan oleh Ali bin Abi Thalib pada abad ke-7 Masehi atau abad ke-1 Hijriah, kemudian dikumpulkan oleh Syarif ar-Radhi dalam kitab Nahj al-Balagha yang diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi, pada akhir abad ke-4 Hijriah atau abad ke-10 hingga ke-11 Masehi.',
  'Kumpulan kutipan ini diucapkan oleh Ali bin Abi Thalib pada abad ke-7 Masehi atau abad ke-1 Hijriah, kemudian dikumpulkan oleh Syarif ar-Radhi dalam kitab Nahj al-Balagha yang diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi, pada akhir abad ke-4 Hijriah atau abad ke-10 hingga ke-11 Masehi.',
  'Karya ini berasal dari Ali bin Abi Thalib pada abad ke-7 Masehi atau abad ke-1 Hijriah, kemudian dikumpulkan oleh Syarif ar-Radhi dalam kitab Nahj al-Balagha yang diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi, pada akhir abad ke-4 Hijriah atau abad ke-10 hingga ke-11 Masehi.',
  // v5-GusDur-short (M singkat, dibaca TTS sebagai "em")
  // Pattern: berbagai tahun + "(1999-2001 M)". Kita tidak bisa list semua variasi tahun,
  // jadi strip oleh prefix pattern di processFile lewat regex (lihat stripDynamicGusDurV5).
  // v4-GusDur-long (panjang + berbelit, sebelum diringkas)
  'Tulisan ini ditulis oleh K.H. Abdurrahman Wahid atau Gus Dur, Presiden Republik Indonesia ke-4 yang menjabat tahun 1999 sampai 2001 Masehi, pada periode aktifnya sebagai cendekiawan dan tokoh masyarakat sepanjang hayatnya yaitu tahun 1940 sampai 2009 Masehi atau abad ke-20 hingga ke-21 Masehi, dihimpun dalam arsip daring GusDur.Net yang dikelola oleh Yayasan Jaringan Gusdurian.',
  'Wawancara ini dilakukan oleh K.H. Abdurrahman Wahid atau Gus Dur, Presiden Republik Indonesia ke-4 yang menjabat tahun 1999 sampai 2001 Masehi, pada periode aktifnya sebagai cendekiawan dan tokoh masyarakat sepanjang hayatnya yaitu tahun 1940 sampai 2009 Masehi atau abad ke-20 hingga ke-21 Masehi, dihimpun dalam arsip daring GusDur.Net yang dikelola oleh Yayasan Jaringan Gusdurian.',
  'Transkrip lisan ini diucapkan oleh K.H. Abdurrahman Wahid atau Gus Dur, Presiden Republik Indonesia ke-4 yang menjabat tahun 1999 sampai 2001 Masehi, pada periode aktifnya sebagai cendekiawan dan tokoh masyarakat sepanjang hayatnya yaitu tahun 1940 sampai 2009 Masehi atau abad ke-20 hingga ke-21 Masehi, dihimpun dalam arsip daring GusDur.Net yang dikelola oleh Yayasan Jaringan Gusdurian.',
  'Pidato ini disampaikan oleh K.H. Abdurrahman Wahid atau Gus Dur, Presiden Republik Indonesia ke-4 yang menjabat tahun 1999 sampai 2001 Masehi, pada periode aktifnya sebagai cendekiawan dan tokoh masyarakat sepanjang hayatnya yaitu tahun 1940 sampai 2009 Masehi atau abad ke-20 hingga ke-21 Masehi, dihimpun dalam arsip daring GusDur.Net yang dikelola oleh Yayasan Jaringan Gusdurian.',
  'Karya ini ditulis oleh K.H. Abdurrahman Wahid atau Gus Dur, Presiden Republik Indonesia ke-4 yang menjabat tahun 1999 sampai 2001 Masehi, pada periode aktifnya sebagai cendekiawan dan tokoh masyarakat sepanjang hayatnya yaitu tahun 1940 sampai 2009 Masehi atau abad ke-20 hingga ke-21 Masehi, dihimpun dalam arsip daring GusDur.Net yang dikelola oleh Yayasan Jaringan Gusdurian.',
  // Also include current notes (for when re-running to refresh)
  ...Object.values(DEFAULT_NOTES['Nahj al-Balagha'] || {}),
];

// Strip v5-GusDur-short notes dynamically. These notes have the pattern:
//   "<Noun> [tahun YYYY Masehi] ini ditulis oleh K.H. Abdurrahman Wahid (Gus
//    Dur), Presiden RI ke-4 (1999-2001 M), dari arsip GusDur.Net[,
//    pertama kali dimuat di <source>]."
// The year and first_pub vary per file, so we can't list them all in
// LEGACY_NOTES_TO_STRIP. Instead, we use a regex.
function stripDynamicGusDurV5(body: string): string {
  // Match from start of body up to and including "dari arsip GusDur.Net." (with
  // optional ", pertama kali dimuat di ..." clause before the final period).
  // Noun can be: Tulisan, Wawancara, Transkrip lisan, Pidato, Karya.
  const re = /^(?:Tulisan(?:\s+tahun\s+\d{4}\s+Masehi)?|Wawancara(?:\s+tahun\s+\d{4}\s+Masehi)?|Transkrip\s+lisan(?:\s+tahun\s+\d{4}\s+Masehi)?|Pidato(?:\s+tahun\s+\d{4}\s+Masehi)?|Karya(?:\s+tahun\s+\d{4}\s+Masehi)?)\s+ini\s+ditulis\s+oleh\s+K\.H\.\s+Abdurrahman\s+Wahid\s+\(Gus\s+Dur\),\s+Presiden\s+RI\s+ke-4\s+\(1999-2001\s+M\),\s+dari\s+arsip\s+GusDur\.Net(?:,\s+pertama\s+kali\s+dimuat\s+di\s+[^.]+)?\.\n*/;
  return body.replace(re, '');
}

function pickNote(fm: Record<string, any>, override?: string): string | null {
  if (override) return override;
  const sourceName = String(fm.source_name || '');
  const category = String(fm.category || 'default');
  const table = DEFAULT_NOTES[sourceName];
  if (!table) return null;
  const raw = table[category] || table.default;
  if (!raw) return null;
  // Dynamic note (per-file, depends on frontmatter like `year`)
  if (raw === '__DYNAMIC__') {
    if (sourceName === 'GusDur.Net') return pickNoteGusDur(fm, category);
    return null;
  }
  return raw;
}

function processFile(filePath: string, noteOverride: string | undefined, force: boolean): { ok: boolean; action: 'added' | 'skipped'; error?: string } {
  const raw = fs.readFileSync(filePath, 'utf8');
  let parsed;
  try {
    parsed = matter(raw);
  } catch (e) {
    return { ok: false, action: 'skipped', error: `YAML parse: ${(e as Error).message}` };
  }

  const fm: Record<string, any> = { ...(parsed.data || {}) };
  if (fm.tts_source_note && !force) {
    return { ok: true, action: 'skipped' };
  }

  const note = pickNote(fm, noteOverride);
  if (!note) {
    return { ok: true, action: 'skipped' }; // unknown source, nothing to add
  }

  // Idempotency: strip any existing note(s) from the start of the body before
  // prepending the new one. We check two sources:
  //   1. The note text stored in frontmatter (tts_source_note_text) — set by
  //      this script on a previous run.
  //   2. A list of legacy note strings (LEGACY_NOTES_TO_STRIP) — covers notes
  //      written by older versions of this script before tts_source_note_text
  //      was tracked.
  // We loop because earlier buggy versions of this script could stack multiple
  // notes at the top of the body; we want to strip ALL of them, not just one.
  // This makes --force safe to re-run: it replaces, never duplicates.
  let body = parsed.content;
  const candidatesToStrip: string[] = [];
  if (typeof fm.tts_source_note_text === 'string') candidatesToStrip.push(fm.tts_source_note_text);
  for (const legacy of LEGACY_NOTES_TO_STRIP) candidatesToStrip.push(legacy);
  // Sort by length desc so the longest matching prefix wins (avoids partial
  // strips when one note is a prefix of another).
  candidatesToStrip.sort((a, b) => b.length - a.length);
  let stripped = true;
  while (stripped) {
    stripped = false;
    for (const cand of candidatesToStrip) {
      if (body.startsWith(cand)) {
        body = body.slice(cand.length).replace(/^\n+/, '');
        stripped = true;
        break; // restart the while loop to re-check with the new body prefix
      }
    }
  }

  // Also strip v5-GusDur-short notes dynamically (regex-based, since year and
  // first_pub vary per file and can't be listed in LEGACY_NOTES_TO_STRIP).
  // Run this AFTER the legacy loop in case a legacy note already matched.
  body = stripDynamicGusDurV5(body).replace(/^\n+/, '');

  // Prepend note as a plain paragraph at the top of the body. Plain text (not
  // italic, not heading) so TTS reads it as a normal declarative sentence.
  const newBody = `${note}\n\n${body.trim()}\n`;

  fm.tts_source_note = true;
  fm.tts_source_note_text = note;
  fm.tts_source_note_added_at = new Date().toISOString();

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
    console.error('Usage: add-source-note.ts --input <dir> | --file <path> [--note "..."] [--force]');
    process.exit(1);
  }

  files.sort();
  console.log(`[add-source-note] ${files.length} files${args.note ? ' | custom note: ' + args.note : ' | auto-detect from frontmatter'}`);

  let added = 0, skipped = 0, failed = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    try {
      const r = processFile(f, args.note, !!args.force);
      if (r.action === 'added') added++;
      else if (r.ok) skipped++;
      else failed++;
      if ((i + 1) % 30 === 0 || i === files.length - 1) {
        console.log(`[${i + 1}/${files.length}] added=${added} skipped=${skipped} failed=${failed}`);
      }
    } catch (e) {
      failed++;
      console.error(`[${i + 1}/${files.length}] [fail] ${f}: ${(e as Error).message}`);
    }
  }
  console.log(`\n[add-source-note] done. added=${added} skipped=${skipped} failed=${failed}`);
}

main();
