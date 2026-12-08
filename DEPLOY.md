# Panduan Deploy Lengkap — Cloudflare Pages + Supabase

Dokumentasi ini memandu kamu dari **mengosongkan project lokal** sampai **aplikasi berjalan production**,
dengan semua langkah detail untuk **Cloudflare Pages** (hosting frontend) dan **Supabase**
(auth + database + edge functions). Ikuti urutan dari A sampai F.

---

## Ringkasan Arsitektur

```
Peserta (browser) ──upload chunk──► Google Drive (storage asli)
                                   ▲
Peserta ──► Cloudflare Pages (frontend statis)
              │
              ├── /functions/* ──► Supabase Edge Functions
              │                        ├── Google Drive API (token, sesi upload, streaming)
              │                        └── Postgres (metadata: settings, collections, upload_sessions, uploads)
              └── Supabase Auth (login admin)
```

- **Frontend** dihost di Cloudflare Pages sebagai static SPA.
- **Edge Functions** dijalankan oleh Supabase dan memanggil Google Drive API.
- **File asli** tidak pernah melewati Cloudflare/Supabase — langsung ke Google Drive.

---

## 0. Prasyarat

- Akun **Cloudflare** (gratis)
- Akun **Supabase** (gratis)
- Akun **Google Cloud** (gratis, untuk OAuth + Drive API)
- Domain (opsional, bisa pakai `*.pages.dev` default dulu)
- Tools lokal: **Node.js 18+**, Git, dan (untuk deploy manual) **Wrangler**

---

## A. Prepare Lokal

```bash
cd ukm-media-portal
npm install          # instal dependency
npm run build        # verifikasi build berhasil, menghasilkan folder dist/
```

Pastikan build sukses (output seperti `✓ built in ...`). Jika ada error type, perbaiki dulu.

**Cek file penting:**

```
ukm-media-portal/
├── public/_redirects          # routing SPA → /* /index.html 200
├── supabase/
│   ├── migrations/001_init.sql
│   └── functions/             # google-oauth, upload-session, upload-complete,
│                              # admin-media, admin-settings, shared/lib.ts
└── src/                       # kode frontend
```

---

## B. Supabase — Database

### B1. Buat proyek Supabase
1. Buka [supabase.com](https://supabase.com) → **New project**.
2. Isi nama, region terdekat, password (catat — untuk dashboard; bukan anon key).
3. Tunggu sampai project **running** (beberapa menit).
4. Catat dua nilai dari sidebar kiri:
   - **Project URL** (`https://xxx.supabase.co`) → ini adalah `VITE_SUPABASE_URL`
   - **anon key** (di **Project Settings → API**) → ini adalah `VITE_SUPABASE_ANON_KEY`

### B2. Jalankan migrasi SQL
1. Di dashboard Supabase → sidebar **SQL Editor** → **New query**.
2. Buka file `supabase/migrations/001_init.sql` dari project lokal, salin isinya, lalu **Run**.
3. Tunggu sampai sukses. Ini akan membuat:
   - Tabel `settings`, `collections`, `upload_sessions`, `uploads` — **semua dengan RLS aktif**
   - Data seed pengaturan default (`upload_enabled`, `max_file_size_mb`, `allowed_extensions`, dll)
   - Fungsi `get_public_settings()` untuk halaman upload publik

**Verifikasi:** di **Table editor** kamu harus melihat 4 tabel tersebut.

### B3. Buat akun admin
Metode paling mudah: **Authentication → Invite people** → isi email + buat password → kirim invite,
lalu selesaikan pendaftaran di email.

Atau via SQL (langsung):

```sql
insert into auth.users (email, encrypted_password, is_super_admin)
values ('admin@organisasi.id', encode(digest('KataSandiKuat123!', 'sha256'), 'hex'), true);
```

> Catatan: di Supabase versi baru, gunakan **Authentication → Users → Add user** melalui
> dashboard atau invite link — jauh lebih mudah dan tidak perlu SQL.

---

## C. Supabase — Edge Functions

### C1. Deploy 5 fungsi
Di dashboard Supabase → sidebar **Edge Functions**:

1. Klik **+ New function**, deploy satu per satu dari folder `supabase/functions/`:
   - `google-oauth`
   - `upload-session`
   - `upload-complete`
   - `admin-media`
   - `admin-settings`
2. Untuk setiap fungsi, paste kode dari `index.ts` di folder masing-masing.
   (File `shared/lib.ts` otomatis ikut karena di-import dengan path relatif.)
3. **Verifikasi deployment:** setiap fungsi harus status **Deployed**.

### C2. Set Secrets (PENTING)
Setiap fungsi butuh akses ke lingkungan. Di dashboard → **Functions → Configuration → Secrets → Add**:

| Nama Secret | Nilai | Keterangan |
| --- | --- | --- |
| `SUPABASE_URL` | `https://xxx.supabase.co` | URL proyek Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | service role key | Di **Project Settings → API → Service Role Key** |
| `ALLOWED_ORIGIN` | `https://<domain-pages>.pages.dev` | **Domain akhir frontend** (lihat bagian E) |
| `GOOGLE_CLIENT_ID` | dari Google Cloud | Lihat bagian D |
| `GOOGLE_CLIENT_SECRET` | dari Google Cloud | Lihat bagian D |
| `GOOGLE_REDIRECT_URI` | `https://<domain-pages>.pages.dev/functions/google-oauth/callback` | Harus sama persis dengan domain akhir |

> `ALLOWED_ORIGIN` **harus** domain produksi final kamu. Jika kamu pakai domain custom
> (mis. `https://media.ukm.or.id`), isi yang itu — bukan `*.pages.dev`.

---

## D. Google Cloud — OAuth & Drive API

### D1. Aktifkan Drive API
1. Buka [console.cloud.google.com](https://console.cloud.google.com).
2. Pilih/buat proyek → ikon kepingan (**APIs & Services → Library**).
3. Cari **Google Drive API** → klik → **Enable**.

### D2. Buat OAuth Client (Web application)
1. **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
2. Tipe aplikasi: **Web application**.
3. Isi **Authorized redirect URI** dengan nilai yang sama persis dengan `GOOGLE_REDIRECT_URI`:
   ```
   https://<domain-pages>.pages.dev/functions/google-oauth/callback
   ```
4. Klik **Create** → catat **Client ID** dan **Client Secret**.

### D3. OAuth Consent Screen — Published (PENTING)
1. **APIs & Services → OAuth consent screen**.
2. Pilih tipe **External** → isi nama aplikasi + email dukungan → **Save**.
3. Tambahkan **Test users** (email admin kamu) — atau langsung lanjut.
4. **Publish app:** di halaman consent screen klik **Publish app** → konfirmasi.

> **Mengapa Published wajib?** Jika status hanya *Testing*, refresh token yang dihasilkan
> akan **kedaluwarsa setiap 7 hari**. Dengan status **Published**, koneksi OAuth bertahan
> jangka panjang tanpa perlu hubungkan ulang setiap minggu.

### D4. (Opsional) Buat folder Drive utama
1. Buka [drive.google.com](https://drive.google.com) dengan akun organisasi.
2. Buat folder mis. `UKM Event Media`.
3. Buka folder → lihat URL: `https://drive.google.com/drive/folders/<ID_FOLDER>`.
4. Salin **`<ID_FOLDER>`** — nanti diisi di halaman **Pengaturan** portal.

---

## E. Cloudflare Pages — Deploy Frontend

### E1. Push ke GitHub (atau GitLab)
Cloudflare Pages perlu source dari Git agar bisa menjalankan build.

```bash
# di Git Bash / terminal, di folder project
git init
git add .
git commit -m "UKM Event Media Portal"

# pastikan .gitignore ada (jika belum):
# node_modules, dist, *.local, .env*

git branch -M main
git remote add origin https://github.com/<user>/ukm-media-portal.git
git push -u origin main
```

### E2. Buat proyek di Cloudflare Pages
1. Cloudflare dashboard → **Workers & Pages → Pages → Create project**.
2. Pilih **Connect to Git** → pilih repo kamu → **Begin setup**.
3. **Build configuration:**
   - Framework preset: **Vite** (Cloudflare akan auto-detect dari `vite.config.ts`)
     - Jika tidak auto: isi manual:
       - **Build command:** `npm run build`
       - **Output directory:** `dist`
   - **Build environment variables (Production):**
     | Variabel | Nilai |
     | --- | --- |
     | `VITE_SUPABASE_URL` | `https://xxx.supabase.co` |
     | `VITE_SUPABASE_ANON_KEY` | anon key Supabase |
4. Klik **Deploy** → tunggu build selesai (beberapa menit pertama).
5. Catat URL: `https://<project-name>.pages.dev` — ini **domain akhir** untuk langkah C2.

### E3. Verifikasi deployment
1. Buka URL Pages → halaman upload publik muncul.
2. Coba `/admin/login` → muncul form login (belum bisa login karena belum ada sesi valid, tapi halamannya render).

> **Penting:** jika kamu deploy dulu dengan `*.pages.dev`, lalu baru ganti ke domain custom di
> langkah F, **update kembali** `ALLOWED_ORIGIN` dan `GOOGLE_REDIRECT_URI` di Supabase secrets
> serta redirect URI di Google Cloud dengan domain final.

---

## F. Custom Domain (Opsional)

### F1. Tambahkan domain
1. Pages → pilih project → **Settings → Domains → Add custom domain**.
2. Masukkan domain, mis. `media.ukm.or.id` → **Continue**.

### F2. Atur DNS
- **Jika domain sudah di Cloudflare:** otomatis selesai, klik **Confirm**.
- **Jika domain di registrar lain:** tambahkan record di DNS registrar:

  | Type | Name | Value |
  | --- | --- | --- |
  | CNAME | `@` | `cname.pages.dev` (atau nilai yang Cloudflare berikan, biasanya `xxx.projects.pages.dev`) |
  | CNAME | `www` | nilai yang sama (jika ingin dukung www) |

  Tunggu propagasi (5–30 menit).

### F3. Aktivasi SSL & redirect www
1. Setelah status **Active**, SSL otomatis provisioning — akses via `https://`.
2. Aktifkan **Add www subdomain** di pengaturan domain agar `www` redirect ke domain utama.

### F4. Update ulang nilai produksi (PENTING)
Ganti semua referensi domain Pages default ke domain custom:

1. **Supabase secrets:**
   - `ALLOWED_ORIGIN` → `https://media.ukm.or.id`
   - `GOOGLE_REDIRECT_URI` → `https://media.ukm.or.id/functions/google-oauth/callback`
2. **Google Cloud Credentials → OAuth client → Authorized redirect URIs:**
   - Tambahkan `https://media.ukm.or.id/functions/google-oauth/callback`
   - (Bisa biarkan yang lama selama masih dipakai; hapus setelah yakin.)
3. **Cloudflare Pages → Custom domains:** pastikan domain sudah **Active**.

---

## G. Pengaturan Awal di Aplikasi

1. Buka **`https://<domain>/admin/login`** → login dengan akun admin yang dibuat di B3.
2. Masuk ke **Pengaturan**:
   - Klik **Hubungkan** →同意 OAuth Google → kembali otomatis ke halaman pengaturan.
   - Masukkan **ID Folder Utama** Drive (dari D4).
   - Buat **Kode Akses Upload** (mis. 8–12 digit, ingat ini — dipakai di QR).
   - Aktifkan **Status Upload Publik**.
   - Atur **Ukuran Maksimal** dan **Ekstensi Diizinkan** → **Simpan**.
3. Masuk **Sesi Acara** → **Buat Sesi** (mis. `Hari 1 - Pembukaan`) → otomatis buat folder di Drive.
4. Klik ikon **Kode QR** di samping sesi → muncul kode QR → **Download PNG QR**.
5. Tampilkan kode QR di lokasi acara. Peserta scan → langsung masuk halaman upload.

---

## H. Verifikasi Akhir (Smoke Test)

| # | Yang dicek | Harus terjadi |
| --- | --- | --- |
| 1 | Buka `/` | Halaman upload publik muncul |
| 2 | Buka `/admin/login` | Form login muncul |
| 3 | Login admin | Berhasil masuk ke Media Library |
| 4 | Settings → Status Google Drive | Menampilkan **Terhubung** |
| 5 | Buat sesi | Folder terbuat di Drive (cek di drive.google.com) |
| 6 | Scan QR di ponsel | Halaman upload terbuka dengan kode & sesi terisi |
| 7 | Upload foto 1MB | Progress berjalan, berakhir dengan **Berhasil masuk ke Google Drive** |
| 8 | Upload file `.txt` | Ditepis: **Jenis file tidak diizinkan** |
| 9 | Upload dengan kode salah | **Kode akses upload tidak valid** |
| 10 | Matikan Status Upload → upload | **Upload saat ini ditutup oleh panitia** |
| 11 | Admin → Media Library | Terlihat file yang diupload, bisa preview video/foto |
| 12 | Admin → Hapus file | Konfirmasi muncul, file hilang dari daftar |

---

## I. Troubleshooting

**`This uploader does not yet support projects that require a build process`**
Kamu menggunakan *Cloudflare Pages Direct Upload* (drag-drop). Itu tidak menjalankan build.
Gunakan **Connect to Git** seperti di E2, atau `wrangler pages deploy dist` (E2 alternatif).

**Build gagal di Cloudflare: `VITE_SUPABASE_URL is not defined`**
Variabel lingkungan belum diatur di **Build environment variables**. Lihat E2.

**Halaman upload muncul, tapi upload gagal `403 Upload saat ini ditutup`**
`upload_enabled` masih `false`. Aktifkan di **Admin → Pengaturan**, atau via SQL:
```sql
update settings set value = 'true' where key = 'upload_enabled';
```

**Upload gagal `Otorisasi Google Drive telah kedaluwarsa`**
Token Google kedaluwarsa. Ke **Admin → Pengaturan → Hubungkan Ulang**. Jika berulang setiap 7 hari,
pastikan consent screen di **Published** (D3).

**Upload gagal `Gagal membuat sesi upload di Drive`**
Cek: (a) `GOOGLE_CLIENT_ID/SECRET` sudah benar; (b) `ALLOWED_ORIGIN` di Supabase sama dengan
domain akses; (c) scope Drive API sudah diaktifkan; (d) redirect URI di Google Cloud cocok.

**Admin Media Library kosong**
Pastikan **ID Folder Utama** sudah diisi dan folder-nya berisi file. Juga cek `drive_root_folder_id`
sudah tersimpan (SQL: `select * from settings where key='drive_root_folder_id'`).

**SSL / domain belum Active**
Cek DNS propagasi (`nslookup media.ukm.or.id`), pastikan record CNAME sudah benar, tunggu 10–30 menit.

**Peserta lihat halaman tapi QR tidak unlock kode**
Pastikan kode QR yang di-scan sesuai dengan **Kode Akses Upload** di Pengaturan. Jika kode diganti,
cetak QR ulang.
