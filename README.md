# UKM Event Media Upload & Management Portal

Portal upload foto dan video acara UKM ke **Google Drive** melalui kode QR, dengan
penyediaan media, manajemen file, dan pemutaran video yang terkunci untuk admin.

**Prinsip arsitektur:** file asli **tidak pernah** melewati atau tersimpan di
Cloudflare atau Supabase. Peserta mengirim byte langsung ke Google Drive melalui
sesi upload resumable (XHR `PUT` per potongan 8 MiB) dari browser mereka.

---

## 1. Struktur Proyek

```
ukm-media-portal/
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
├── tailwind.config.js
├── postcss.config.js
├── public/
│   └── _redirects              # /* /index.html 200  (SPA routing di Cloudflare Pages)
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── index.css               # Sistem desain Zinc (tailwind components)
│   ├── lib/
│   │   ├── supabase.ts         # Supabase client (anon key)
│   │   ├── api.ts              # Client untuk Edge Functions
│   │   ├── types.ts
│   │   ├── format.ts
│   │   ├── qr.ts               # Render + download PNG kode QR
│   │   └── chunkUploader.ts    # Mesin upload chunk XHR (8 MiB, retry/resume)
│   ├── components/
│   │   ├── AdminLayout.tsx     # Sidebar/topbar admin + guard sesi
│   │   ├── Modal.tsx
│   │   ├── Toast.tsx
│   │   ├── MediaCard.tsx       # Grid/list + kebab menu
│   │   ├── VideoPlayerModal.tsx
│   │   ├── ImageLightbox.tsx
│   │   └── ItemDialogs.tsx     # Rename / Move / Delete confirm
│   └── pages/
│       ├── Home.tsx            # Halaman upload publik (QR)
│       ├── AdminLogin.tsx
│       └── admin/
│           ├── AdminMedia.tsx
│           ├── AdminCollections.tsx
│           └── AdminSettings.tsx
└── supabase/
    ├── migrations/
    │   └── 001_init.sql        # Skema + RLS + RPC get_public_settings
    └── functions/
        ├── shared/lib.ts       # Helpers: CORS, token refresh, root containment
        ├── google-oauth/index.ts
        ├── upload-session/index.ts
        ├── upload-complete/index.ts
        ├── admin-media/index.ts
        └── admin-settings/index.ts
```

## 2. Variabel Lingkungan

**Frontend (Cloudflare Pages Build Env):**

| Variabel | Nilai |
| --- | --- |
| `VITE_SUPABASE_URL` | URL proyek Supabase (`https://xxx.supabase.co`) — **juga dipakai untuk memanggil Edge Functions** (`https://xxx.supabase.co/functions/*`) |
| `VITE_SUPABASE_ANON_KEY` | Anon key Supabase |

**Edge Functions (Supabase Secrets — set di dashboard Supabase → Functions → Configuration):**

| Secret | Nilai |
| --- | --- |
| `SUPABASE_URL` | URL proyek Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key Supabase |
| `ALLOWED_ORIGIN` | URL produksi Cloudflare Pages (mis. `https://ukm-media.pages.dev`) |
| `GOOGLE_CLIENT_ID` | Client ID OAuth Google |
| `GOOGLE_CLIENT_SECRET` | Client secret OAuth Google |
| `GOOGLE_REDIRECT_URI` | `https://<domain-pages>/functions/google-oauth/callback` |

---

## 3. Setup Checklist

> **📖 Panduan deploy langkah-demi-langkah yang lengkap** (Cloudflare Pages, Supabase,
> Google OAuth, custom domain, verifikasi, troubleshooting) ada di **[DEPLOY.md](DEPLOY.md)**.
> Baca DEPLOY.md secara berurutan dari bagian A sampai H — semua langkah detail ada di sana.

Ringkasan cepat:

**A. Google Cloud Console — OAuth & Drive**
1. Aktifkan **Google Drive API**.
2. Buat **OAuth Consent Screen** (External) → **Publish** (Published agar refresh token
   tidak kedaluwarsa setiap 7 hari).
3. Buat **OAuth Client ID** (Web application) dengan redirect URI
   `https://<domain-pages>/functions/google-oauth/callback`.
4. Catat Client ID / Secret.

**B. Supabase**
1. Jalankan `supabase/migrations/001_init.sql` via **SQL Editor**.
2. Deploy 5 Edge Functions: `google-oauth`, `upload-session`, `upload-complete`,
   `admin-media`, `admin-settings`.
3. Set 6 secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_ORIGIN`,
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`.
4. Buat akun admin.

**C. Cloudflare Pages**
1. Push ke Git → **Connect to Git** (jangan direct upload — tidak jalankan build).
2. Build command: `npm run build` · Output: `dist`.
3. Env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
4. Custom domain opsional — lihat **DEPLOY.md bagian F**.

### A. Google Cloud Console — OAuth & Drive

1. Buka [console.cloud.google.com](https://console.cloud.google.com) → buat proyek (atau pilih yang ada).
2. **Aktifkan Google Drive API:** Menu *APIs & Services → Library → cari "Google Drive API" → Aktifkan.
3. **OAuth Consent Screen** (*APIs & Services → OAuth consent screen*):
   - Pilih **External**.
   - Isi nama aplikasi dan email dukungan.
   - Tambahkan penguji (email akun admin) — atau gunakan **"Publish"** aplikasi.
   - **Penting:** setelah mengaktifkan, ubah status ke **Published (Dipublikasikan)**.
     Dengan status *Testing*, refresh token akan kedaluwarsa setiap **7 hari**;
     status Published menjaga koneksi tetap valid jangka panjang.
4. **OAuth Client ID:** *APIs & Services → Credentials → Create Credentials → OAuth client ID*.
   - Tipe aplikasi: **Web application**.
   - **Authorized redirect URI:** `https://<domain-pages>/functions/google-oauth/callback`
     (ganti `<domain-pages>` dengan URL Cloudflare Pages Anda, mis. `https://ukm-media.pages.dev/functions/google-oauth/callback`).
   - Catat **Client ID** dan **Client Secret**.
5. (Opsional) Buat folder khusus di Drive organisasi; salin **ID folder** dari tautan
   (bagian setelah `/folder/d/`) untuk diisi di Pengaturan portal nanti.

### B. Supabase

1. Buat proyek Supabase (free tier cukup).
2. Jalankan migrasi SQL: **SQL Editor** → buka `supabase/migrations/001_init.sql` → **Run**.
   Ini membuat tabel `settings`, `collections`, `upload_sessions`, `uploads`
   dengan RLS aktif pada semua tabel, data seed pengaturan default, dan fungsi
   `get_public_settings()`.
3. **Deploy Edge Functions:** buka **Functions** di dashboard, lalu deploy setiap
   fungsi dari folder `supabase/functions/`:
   `google-oauth`, `upload-session`, `upload-complete`, `admin-media`, `admin-settings`
   (gunakan Deno 1.x / **Deno 2** — fungsi ini sudah diverifikasi tipe dengan `deno check`).
4. **Set Secrets** (Dashboard → Functions → Configuration → Secrets): isi keenam
   variabel seperti tabel di atas. `ALLOWED_ORIGIN` harus sama persis dengan domain
   Cloudflare Pages — ini juga dikirim sebagai header `Origin` saat membuat sesi
   upload sehingga Google Drive mengikat izin CORS ke domain Anda.
5. **Buat akun admin:** via **Authentication → Invite** atau SQL:
   ```sql
   insert into auth.users (email, password.hash)
   values ('admin@organisasi.id', encode(digest('kata-sandi-kuat', 'sha256'), 'hex'));
   ```
   (Atau gunakan dashboard Supabase untuk membuat pengguna dengan email/password.)
6. (Opsional) Supabase bebas termasuk bandwidth dan basis data; edge functions
   berjalan di jaringan edge Supabase.

### C. Cloudflare Pages

1. **Connect Repository:** buat proyek Pages, pilih repository yang berisi
   folder `ukm-media-portal/`, branch produksi (mis. `main`).
2. **Build settings:**
   - Framework preset: **Vite** (atau *None* lalu isi):
     - Build command: `npm run build`
     - Output directory: `dist`
3. **Environment variables:** tambahkan `VITE_SUPABASE_URL` dan
   `VITE_SUPABASE_ANON_KEY` (lihat tabel di atas).
4. **Deploy.** `public/_redirects` memastikan route SPA (`/admin/*`) kembal ke
   `index.html` dengan status 200.
5. Catat URL Pages (mis. `https://ukm-media.pages.dev`) — isi ke `ALLOWED_ORIGIN`
   (Supabase secret) dan **Authorized redirect URI** (Google, langkah A4).

### D. Pengaturan Awal di Aplikasi

1. Masuk admin di `/admin/login`.
2. **Pengaturan → Hubungkan** Google Drive (setujui OAuth; token disimpan di
   `settings` dan diperbarui otomatis — diperbarui 90 detik sebelum kedaluwarsa).
3. Isi **ID Folder Utama** Drive.
4. Buat **Kode Akses Upload**, aktifkan **Status Upload Publik**, atur
   batas ukuran dan ekstensi.
5. **Sesi Acara → Buat Sesi** (secara otomatis membuat subfolder di folder utama
   Drive). Klik ikon kode QR per sesi untuk menampilkan/mengunduh PNG kode QR.
6. Tampilkan kode QR di lokasi acara: peserta memindai → langsung masuk halaman
   upload dengan kode dan sesi terisi.

## 4. Verifikasi yang Telah Dilakukan

- ✅ `npm run build` (TypeScript strict + Vite) sukses tanpa error/peringatan.
- ✅ Semua Edge Function lulus `deno check` (Deno 2.9.8).
- ✅ Migrasi SQL dijalankan dan divalidasi di Postgres (PGlite): tabel, RLS pada
  semua tabel, 8 policy, seed pengaturan, RPC `get_public_settings()`, constraint
  unik/CHECK, dan perilaku FK `ON DELETE SET NULL`.

## 5. Catatan Keamanan

- **Zero-server-storage:** byte file hanya bergerak browser → Google Drive.
- **Root containment:** setiap operasi admin (list/stream/thumb/rename/move/delete)
  diverifikasi berjalan di dalam `drive_root_folder_id` melalui penelusuran rantai
  `parents` (maksimal 12 tingkat); item di luar root mengembalikan 404.
- **RLS:** tabel `uploads` dan `upload_sessions` tidak bisa dibaca publik;
  `settings` hanya bisa diakses service role via Edge Functions; `collections`
  hanya mengekspos `id, name, slug` yang aktif kepada publik.
- Streaming video proksi mengiur header `Range` (206), `Accept-Ranges: bytes`,
  dan `Cache-Control: private, no-store`.
- `DELETE /item` wajib konfirmasi `{ confirm: "DELETE" }` dan menghapus
  folder secara rekursif (terdalam dulu) sebelum file catatan di Supabase.
