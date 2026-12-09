# UKM Event Media Portal

Portal pengumpulan dan pengelolaan foto/video acara UKM berbasis **kode QR** yang mengunggah media langsung ke **Google Drive**, dilengkapi dashboard admin untuk manajemen sesi, pratinjau foto, dan pemutaran video.

**Prinsip arsitektur — Zero-Server-Storage:**  
Byte file asli **tidak pernah melewati atau tersimpan** di Cloudflare maupun Supabase. Browser peserta mengunggah potongan data (chunk `8 MiB` via XHR `PUT`) langsung ke sesi *resumable upload* Google Drive.

---

## Fitur Utama

### Halaman Peserta (`/`)
- **Upload Tanpa Login via QR:** Peserta memindai kode QR acara untuk membuka halaman upload dengan kode akses dan sesi acara terisi otomatis.
- **Upload Resumable Langsung ke Google Drive:** Mendukung file besar (foto & video hingga batas yang ditentukan admin) dengan progress bar per file dan *retry* otomatis per potongan.
- **Validasi Ganda (Client & Server):** Pengecekan status buka/tutup upload, kode akses, ekstensi file yang diizinkan, dan batas ukuran maksimal.
- **Privasi Terjaga:** Peserta hanya dapat mengunggah dan tidak dapat melihat atau mengunduh file milik peserta lain.

### Panel Admin (`/admin/*`)
- **Media Library (`/admin/media`):** Jelajah folder acara, tampilan grid & daftar, filter tipe (Foto/Video/Folder), pratinjau foto (*lightbox* dengan zoom & navigasi keyboard), pemutar video streaming (*Range-aware*), download file asli, buat folder, ubah nama, pindahkan, dan hapus item.
- **Sesi Acara & Kode QR (`/admin/collections`):** Buat sesi acara (otomatis membuat subfolder di Google Drive), ubah nama sesi & folder Drive, aktif/nonaktifkan sesi, hapus sesi beserta folder Drive, serta tampilkan/unduh PNG **Kode QR per Sesi** maupun **Kode QR Utama**.
- **Pengaturan (`/admin/settings`):** Hubungkan/putuskan koneksi Google Drive (OAuth 2.0 dengan *auto-refresh* token), tombol instan buka/tutup upload publik, atur kode akses, batas ukuran maksimal, ekstensi diizinkan, dan ID Folder Utama Drive (mendukung penempelan URL Drive penuh maupun ID folder langsung).

---

## Arsitektur

```text
Peserta (Browser) ──── XHR PUT (8 MiB chunks) ────► Google Drive (Storage Asli)
       │                                                     ▲
       ▼                                                     │ Drive API v3
Cloudflare Pages (Static SPA)                                │
       ├── Auth & DB Query ──────► Supabase (Auth + Postgres + RLS)
       └── /functions/v1/* ──────► Supabase Edge Functions (Deno)
                                    ├── google-oauth    (OAuth 2.0 + token refresh)
                                    ├── upload-session  (Validasi kode & buat URI upload)
                                    ├── upload-complete (Verifikasi & catat metadata)
                                    ├── admin-media     (List, stream, thumb, CRUD Drive)
                                    └── admin-settings  (Baca/simpan konfigurasi)
```

---

## Teknologi

| Lapisan | Teknologi |
| --- | --- |
| Frontend | React 18, TypeScript (strict), Vite 6, Tailwind CSS 3, React Router 6 |
| Ikon & QR | `lucide-react`, `qrcode` |
| Backend / API | Supabase Edge Functions (Deno) |
| Database & Auth | Supabase PostgreSQL (dengan Row Level Security) & Supabase Auth |
| Storage Media | Google Drive API v3 (Resumable Upload & Streaming Proxy) |
| Hosting Frontend | Cloudflare Pages (`public/_redirects` untuk SPA routing) |

---

## Struktur Proyek

```text
ukm-media-portal/
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
├── tailwind.config.js
├── postcss.config.js
├── DEPLOY.md                         # Panduan deploy langkah-demi-langkah
├── public/
│   └── _redirects                    # /* /index.html 200 (SPA routing Cloudflare Pages)
├── src/
│   ├── main.tsx
│   ├── App.tsx                       # Routing publik & admin
│   ├── index.css                     # Sistem desain Zinc (Tailwind components)
│   ├── lib/
│   │   ├── supabase.ts               # Client Supabase (anon key)
│   │   ├── api.ts                    # Client REST ke Supabase Edge Functions (/functions/v1/*)
│   │   ├── authToken.ts              # Cache sinkron access token untuk media URL
│   │   ├── useAuthMedia.ts           # Fetcher terautentikasi + cache blob untuk thumbnail/foto
│   │   ├── chunkUploader.ts          # Mesin upload resumable per potongan 8 MiB
│   │   ├── qr.ts                     # Render canvas & ekspor PNG kode QR
│   │   ├── format.ts                 # Utilitas format ukuran, tanggal, durasi, ekstensi
│   │   ├── logger.ts                 # Ring buffer logger untuk debugging API
│   │   └── types.ts
│   ├── components/
│   │   ├── AdminLayout.tsx           # Sidebar/topbar admin + guard sesi auth
│   │   ├── ErrorBoundary.tsx         # Penangkap error render global
│   │   ├── MediaCard.tsx             # Kartu grid, baris list, dan menu aksi
│   │   ├── VideoPlayerModal.tsx      # Pemutar video streaming + fallback codec
│   │   ├── ImageLightbox.tsx         # Pratinjau foto layar penuh + zoom
│   │   ├── ItemDialogs.tsx           # Modal Rename / Move / Delete item
│   │   ├── Modal.tsx                 # Komponen modal dasar
│   │   ├── Toast.tsx                 # Notifikasi toast & spinner
│   │   └── LogPanel.tsx              # Panel log debug panggilan API
│   └── pages/
│       ├── Home.tsx                  # Halaman upload publik (QR)
│       ├── AdminLogin.tsx            # Halaman masuk admin
│       └── admin/
│           ├── AdminMedia.tsx        # Manajemen media Google Drive
│           ├── AdminCollections.tsx  # Manajemen sesi acara & generator QR
│           ├── AdminSettings.tsx     # Konfigurasi Drive OAuth & kebijakan upload
│           └── AdminDriveCallback.tsx# Handler callback Google OAuth terautentikasi
└── supabase/
    ├── config.toml                   # Konfigurasi Edge Functions (verify_jwt admin-media)
    ├── migrations/
    │   └── 001_init.sql              # Skema tabel, RLS, indeks, & RPC get_public_settings
    └── functions/
        ├── shared/lib.ts             # Helper CORS, ekstraksi folder ID, token refresh, root containment
        ├── google-oauth/index.ts     # GET /connect, POST & GET /callback
        ├── upload-session/index.ts   # Inisiasi sesi resumable upload publik
        ├── upload-complete/index.ts  # Verifikasi & pencatatan file selesai upload
        ├── admin-media/index.ts      # API manajemen & streaming media admin
        └── admin-settings/index.ts   # API baca/simpan pengaturan admin
```

---

## Variabel Lingkungan

### 1. Frontend (`.env` lokal / Cloudflare Pages Build Env)

| Variabel | Keterangan |
| --- | --- |
| `VITE_SUPABASE_URL` | URL proyek Supabase (`https://<project-ref>.supabase.co`). Dipakai juga sebagai basis pemanggilan Edge Functions (`/functions/v1/*`). |
| `VITE_SUPABASE_ANON_KEY` | Public Anon Key Supabase. |
| `VITE_FUNCTIONS_BASE` *(opsional)* | Override URL Edge Functions untuk pengembangan lokal (mis. `http://localhost:54321/functions/v1`). |

### 2. Supabase Edge Functions Secrets

Atur melalui **Supabase Dashboard → Edge Functions → Secrets** atau `npx supabase secrets set`:

| Secret | Contoh Nilai | Keterangan |
| --- | --- | --- |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` | URL proyek Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | `eyJ...` | Service role key (hanya untuk Edge Functions, jangan dipakai di frontend) |
| `ALLOWED_ORIGIN` | `https://media.ukm.or.id` | Origin frontend yang diizinkan CORS. Mendukung beberapa origin dipisah koma (mis. tambahkan `,http://localhost:5173` saat pengujian lokal) |
| `GOOGLE_CLIENT_ID` | `xxx.apps.googleusercontent.com` | OAuth 2.0 Client ID (Web application) dari Google Cloud |
| `GOOGLE_CLIENT_SECRET` | `GOCSPX-...` | OAuth 2.0 Client Secret |
| `GOOGLE_REDIRECT_URI` | `https://media.ukm.or.id/admin/settings/drive/callback` | Harus sama persis dengan **Authorized redirect URI** di Google Cloud Console *(path `/functions/google-oauth/callback` juga didukung sebagai alias)* |

---

## Pengembangan Lokal

**Prasyarat:** Node.js 18+ dan proyek Supabase yang sudah menjalankan migrasi `001_init.sql`.

```bash
# 1. Instal dependensi
npm install

# 2. Buat file .env di root proyek berisi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY

# 3. Jalankan server pengembangan (http://localhost:5173)
npm run dev

# 4. Build produksi (TypeScript strict check + Vite bundle)
npm run build
```

> Untuk pengujian lokal terhadap Edge Functions di Supabase Cloud, pastikan `http://localhost:5173` ikut dimasukkan ke secret `ALLOWED_ORIGIN` (dipisah koma).

---

## Ringkasan Deploy Produksi

Panduan langkah-demi-langkah lengkap tersedia di **[DEPLOY.md](DEPLOY.md)**. Ringkasannya:

1. **Google Cloud Console**
   - Aktifkan **Google Drive API**.
   - Atur **OAuth Consent Screen** (External) lalu ubah status ke **Published** agar *refresh token* tidak kedaluwarsa setiap 7 hari.
   - Buat **OAuth Client ID** tipe *Web application* dengan *Authorized redirect URI*:
     ```text
     https://<domain-anda>/admin/settings/drive/callback
     ```

2. **Supabase (Database, Auth & Edge Functions)**
   - Jalankan [supabase/migrations/001_init.sql](supabase/migrations/001_init.sql) melalui **SQL Editor**.
   - Buat akun admin melalui **Authentication → Users → Add user** (nonaktifkan *public signups* di **Authentication → Providers → Email** agar hanya admin yang bisa memiliki akun).
   - Set seluruh 6 secrets Edge Functions (lihat tabel di atas).
   - Deploy ke-5 Edge Functions (`admin-media` memakai `--no-verify-jwt` karena streaming `<video src>` mengirim token via query parameter dan divalidasi langsung di dalam fungsi):
     ```bash
     npx supabase functions deploy google-oauth
     npx supabase functions deploy upload-session
     npx supabase functions deploy upload-complete
     npx supabase functions deploy admin-settings
     npx supabase functions deploy admin-media --no-verify-jwt
     ```

3. **Cloudflare Pages**
   - Hubungkan repository Git (**Connect to Git**).
   - **Build command:** `npm run build` · **Output directory:** `dist`.
   - Tambahkan environment variables `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY`.
   - File `public/_redirects` memastikan semua route SPA (`/admin/*`) kembali ke `index.html` dengan status `200`.

4. **Konfigurasi Awal di Aplikasi**
   - Masuk melalui `/admin/login`.
   - Buka **Pengaturan → Hubungkan** Google Drive, lalu tempel **ID atau URL Folder Utama** Drive, buat **Kode Akses Upload**, dan aktifkan **Status Upload Publik**.
   - Buka **Sesi Acara → Buat Sesi** lalu unduh **PNG Kode QR** untuk dibagikan di lokasi acara.

---

## Catatan Keamanan

- **Zero-Server-Storage:** File asli peserta langsung mengalir dari browser ke Google Drive tanpa transit di server aplikasi.
- **Root Containment:** Setiap operasi `admin-media` (list, stream, thumb, rename, move, delete) memverifikasi bahwa item berada di dalam `drive_root_folder_id` melalui penelusuran rantai `parents` (maksimal 12 tingkat) dan memblokir penghapusan folder utama itu sendiri.
- **OAuth Callback Terautentikasi:** Penukaran kode OAuth melalui `POST /functions/v1/google-oauth/callback` mewajibkan sesi JWT admin yang valid; token Google Drive hanya disimpan di tabel `settings` yang terkunci penuh oleh RLS (`service_role` only).
- **Row Level Security (RLS):** Aktif pada seluruh tabel (`settings`, `collections`, `upload_sessions`, `uploads`). Tabel `uploads` dan `upload_sessions` tertutup total bagi pengguna publik (`anon`), sementara `collections` hanya mengizinkan `anon` membaca baris yang aktif (`is_active = true`). Pastikan pendaftaran publik (*Allow new users to sign up*) dinonaktifkan di Supabase Auth karena seluruh pengguna terautentikasi diperlakukan sebagai admin.
- **Streaming Aman:** Endpoint streaming video meneruskan header `Range` (`206 Partial Content`), `Accept-Ranges: bytes`, dan `Cache-Control: private, no-store`. Penghapusan item mewajibkan konfirmasi `{ "confirm": "DELETE" }` dan menghapus folder secara rekursif (terdalam lebih dulu) sebelum membersihkan catatan metadata di database.

---

## Lisensi

Proyek ini dibuat untuk kebutuhan internal dan dokumentasi acara UKM. Silakan sesuaikan lisensi sesuai kebijakan organisasi Anda sebelum publikasi.
