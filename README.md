# Pustakaswara Arsip

Arsip karya tokoh besar (Ali bin Abi Thalib, Gus Dur, dan lainnya) dalam format Markdown bersih dengan metadata YAML terstruktur. Dibangun sebagai perpustakaan digital yang siap untuk text-to-speech (TTS), pencarian, dan baca ulang jangka panjang.

## Isi Arsip

```
archives/
└── ali-bin-abi-thalib/
    ├── works/nahj-al-balagha/
    │   ├── khutbah/              240 file — EN + Arab asli (referensi bilingual)
    │   │   └── id/               240 file — terjemahan Indonesia (Arab dibuang, siap TTS)
    │   └── surat/                79 file — EN + Arab asli
    │       └── id/               79 file — terjemahan Indonesia
    └── quotes/
        ├── hikmah.md             462 kutipan — EN + Arab (referensi)
        └── id/hikmah.md          462 kutipan — terjemahan Indonesia (sitasi tetap)
```

### Dua Versi per Karya

| Versi | Lokasi | Isi | Tujuan |
|---|---|---|---|
| **Referensi (EN+AR)** | `archives/.../khutbah/001-*.md` | Teks Inggris + blockquote Arab asli | Referensi orisinal, verifikasi terjemahan |
| **Terjemahan ID** | `archives/.../khutbah/id/001-*.md` | Hanya terjemahan Indonesia + metadata | Siap dibaca TTS, distribusi luas |

## Struktur File Markdown

Setiap file `.md` diawali dengan YAML frontmatter lengkap:

```yaml
---
id: ali-bin-abi-thalib-nahj-al-balagha-khutbah-001
title: "Sermon 1: Praise is due to Allah..."
slug: sermon-1-praise-due-allah
author: Ali bin Abi Thalib
author_role: Khalifah ke-4
author_dates: 599-661 CE
source_url: https://www.al-islam.org/...
source_name: Nahj al-Balagha
source_collector: Syarif ar-Radhi
category: khutbah
language: id                    # atau "en" untuk versi referensi
language_original: ar
content_hash: sha256:...
word_count: 5317
entry_number: 1
translated_from: en             # hanya di versi ID
translation_method: google-translate-free (clients5)
arabic_stripped: true           # hanya di versi ID
tts_source_note: true           # hanya di versi ID
---

Khutbah ini disampaikan oleh Ali bin Abi Thalib pada abad ke-7 Masehi atau abad
ke-1 Hijriah, kemudian dikumpulkan oleh Syarif ar-Radhi dalam kitab Nahj al-Balagha
yang diselesaikan pada bulan Rajab tahun 400 Hijriah atau sekitar tahun 1010 Masehi,
pada akhir abad ke-4 Hijriah atau abad ke-10 hingga ke-11 Masehi.

[isi terjemahan Indonesia...]
```

### Keterangan Waktu di Body (untuk TTS)

Setiap file versi ID diawali baris keterangan waktu di body (di luar YAML) agar
dibaca oleh TTS. Memuat dua periode:

1. **Periode penyampaian oleh tokoh**: abad ke-7 Masehi / abad ke-1 Hijriah
   (masa hidup Ali bin Abi Thalib, ~599–661 CE / 23 BH–40 AH)
2. **Periode penyusunan kitab**: bulan Rajab tahun 400 Hijriah / ~1010 Masehi
   (akhir abad ke-4 H / abad ke-10–11 M — saat Syarif ar-Radhi menyusun Nahj al-Balagha)

## Skill: web-scrap-archive

Skill `skills/web-scrap-archive/` berisi 4 script TypeScript yang dipakai untuk
membangun arsip ini. Lihat `skills/web-scrap-archive/SKILL.md` untuk dokumentasi
lengkap penggunaan.

| Script | Fungsi |
|---|---|
| `scripts/scrape.ts` | Scrape web → Markdown + YAML (mode: full/batch/quotes) |
| `scripts/translate.ts` | Terjemah EN→ID via Google Translate free (clients5) |
| `scripts/strip-arabic.ts` | Buang blockquote Arab dari file ID (keep sitasi) |
| `scripts/add-source-note.ts` | Tambah baris sumber+tahun di body untuk TTS |
| `scripts/adapters/al-islam-org.ts` | Adapter spesifik untuk al-islam.org |

### Dependencies

```bash
bun add cheerio turndown gray-matter
```

## Sumber

| Tokoh | Karya | Sumber Scrap | Bahasa Sumber | Status |
|---|---|---|---|---|
| Ali bin Abi Thalib | Nahj al-Balagha (240 khutbah + 79 surat + 462 hikmah) | al-islam.org | EN + Arab | Lengkap |
| — | — | — | — | (tokoh berikutnya menyusul) |

## Lisensi

Konten arsip bersumber dari al-islam.org (konten Islam publik). Skill dan script
dalam repositori ini bebas digunakan untuk tujuan non-komersial.
