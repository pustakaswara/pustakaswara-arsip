# Workflow: AI ↔ GitHub via PAT

Dokumen ini menjelaskan alur kerja antara AI (di sandbox z.ai cloud) dan
repositori GitHub `pustakaswara/pustakaswara-arsip`. Tujuannya: AI bisa
coding, generate arsip, dan push ke GitHub kapan saja; user bisa backup dan
download dari Mac lokal di Indonesia.

## Arsitektur

```
Mac lokal (Indonesia)          z.ai Cloud Sandbox (AI)
┌─────────────────────┐        ┌──────────────────────────────────┐
│  User               │        │  /home/z/my-project/             │
│  - download arsip   │ ←──→   │    archives/      (dipush)       │
│  - backup GitHub    │  git   │    skills/        (dipush)       │
│  - beri PAT ke AI   │  push  │    README.md      (dipush)       │
│                     │        │    /home/z/.pustakaswara/config  │
└─────────────────────┘        │      (PAT, tidak dipush)         │
                               └──────────────────────────────────┘
                                          ↓ git push (via PAT)
                               ┌──────────────────────────────────┐
                               │  github.com/pustakaswara/        │
                               │    pustakaswara-arsip (PUBLIC)   │
                               └──────────────────────────────────┘
```

## Konfigurasi (sudah disimpan di sandbox)

File `/home/z/.pustakaswara/config` berisi:

```
GITHUB_USER=pustakaswara
GITHUB_REPO=pustakaswara-arsip
GITHUB_PAT=github_pat_...    (Personal Access Token, rahasia)
GITHUB_REMOTE_URL=https://github.com/pustakaswara/pustakaswara-arsip.git
```

File ini ada di **luar** git repo → tidak pernah di-push ke GitHub. PAT hanya
tersimpan di sandbox dan di `.git/config` (remote URL).

## Remote URL

Git remote dikonfigurasi dengan PAT embedded:

```
remote "origin":
  url = https://pustakaswara:<PAT>@github.com/pustakaswara/pustakaswara-arsip.git
```

Ini tersimpan di `.git/config` (lokal, tidak di-push). Jadi `git push` tidak
perlu prompt password.

## Alur Kerja AI

### Skenario 1: Generate arsip baru lalu push

```bash
cd /home/z/my-project

# 1. Scrape karya baru
bun run skills/web-scrap-archive/scripts/scrape.ts batch \
  --index-url "https://..." --adapter ... --person ... --collection ...

# 2. Translate EN → ID
bun run skills/web-scrap-archive/scripts/translate.ts \
  --input archives/<person>/works/<collection> --from en --to id

# 3. Strip Arabic dari file ID
bun run skills/web-scrap-archive/scripts/strip-arabic.ts \
  --input archives/<person>/works/<collection>/khutbah/id

# 4. Tambah source note untuk TTS
bun run skills/web-scrap-archive/scripts/add-source-note.ts \
  --input archives/<person>/works/<collection>/khutbah/id --force

# 5. Push ke GitHub
git add archives/ skills/
git commit -m "feat: tambah arsip <person> <collection>"
git push origin main
```

### Skenario 2: Sandbox reset — restore dari GitHub

Jika sandbox z.ai ter-reset (arsip lokal hilang), AI bisa restore dari GitHub:

```bash
cd /home/z/my-project

# Cek apakah arsip sudah ada di GitHub
git remote -v  # jika remote belum ada, set ulang (lihat di bawah)

# Pull arsip terbaru dari GitHub
git pull origin main
# atau clone fresh:
# git clone https://github.com/pustakaswara/pustakaswara-arsip.git archives-restore

# Setelah restore, arsip siap dipakai/dilanjutkan
```

### Skenario 3: Sandbox reset — PAT hilang

Jika `/home/z/.pustakaswara/config` hilang (sandbox reset total):

1. AI minta user untuk kasih PAT baru (atau PAT lama jika masih valid)
2. User kirim PAT di chat z.ai
3. AI simpan ke `/home/z/.pustakaswara/config`:
   ```bash
   mkdir -p /home/z/.pustakaswara
   cat > /home/z/.pustakaswara/config << 'EOF'
   GITHUB_USER=pustakaswara
   GITHUB_REPO=pustakaswara-arsip
   GITHUB_PAT=<PAT-dari-user>
   GITHUB_REMOTE_URL=https://github.com/pustakaswara/pustakaswara-arsip.git
   EOF
   chmod 600 /home/z/.pustakaswara/config
   ```
4. Set remote git:
   ```bash
   cd /home/z/my-project
   git remote remove origin 2>/dev/null
   source /home/z/.pustakaswara/config
   git remote add origin "https://${GITHUB_USER}:${GITHUB_PAT}@github.com/${GITHUB_USER}/${GITHUB_REPO}.git"
   ```
5. AI bisa push lagi.

## Setup Awal (referensi, sudah dilakukan)

```bash
# 1. Simpan PAT
mkdir -p /home/z/.pustakaswara
cat > /home/z/.pustakaswara/config << 'EOF'
GITHUB_USER=pustakaswara
GITHUB_REPO=pustakaswara-arsip
GITHUB_PAT=<PAT>
GITHUB_REMOTE_URL=https://github.com/pustakaswara/pustakaswara-arsip.git
EOF
chmod 600 /home/z/.pustakaswara/config

# 2. Init git (hanya track archives/ + skills/web-scrap-archive/ + docs)
cd /home/z/my-project
rm -rf .git
git init -b main
git config user.name "pustakaswara-ai"
git config user.email "pustakaswara@users.noreply.github.com"

# 3. Set .gitignore (whitelist: hanya archives/ + skills/web-scrap-archive/ + README)
# (lihat .gitignore di repo)

# 4. Set remote dengan PAT
source /home/z/.pustakaswara/config
git remote add origin "https://${GITHUB_USER}:${GITHUB_PAT}@github.com/${GITHUB_USER}/${GITHUB_REPO}.git"

# 5. Commit + push
git add archives/ skills/ README.md WORKFLOW.md .gitignore
git commit -m "init: arsip Ali bin Abi Thalib (Nahj al-Balagha) + skill web-scrap-archive"
git push -u origin main
```

## Catatan Keamanan

- **PAT hanya di sandbox** (`/home/z/.pustakaswara/config`) dan di `.git/config`
  (lokal). Tidak pernah di-commit atau di-push.
- **`.gitignore` whitelist** memastikan hanya `archives/`, `skills/web-scrap-archive/`,
  `README.md`, `WORKFLOW.md`, `.gitignore` yang di-push. Tidak ada `.env`,
  `node_modules`, atau file sensitif lain.
- **PAT bisa di-rotate** kapan saja via GitHub Settings → Developer settings →
  Personal access tokens. Setelah rotate, update `/home/z/.pustakaswara/config`
  dan `.git/config` remote URL.
- **Repo bersifat publik** — konten arsip memang untuk dibagikan. Jangan push
  file sensitif.

## Verifikasi Push Berhasil

```bash
# Cek log lokal
git log --oneline -5

# Cek remote
git ls-remote origin --heads

# Cek via API (tanpa PAT, karena publik)
curl -sS "https://api.github.com/repos/pustakaswara/pustakaswara-arsip/commits?per_page=3" \
  | python3 -c "import sys,json; [print(c['sha'][:7], c['commit']['message'][:80]) for c in json.load(sys.stdin)]"
```
