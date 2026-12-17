# UKM Event Media Portal

Portal pengumpulan, penayangan galeri, dan pengelolaan foto/video acara UKM berbasis **kode QR** yang mengunggah media langsung ke **Google Drive**, berjalan **100% di Cloudflare Pages + Cloudflare Pages Functions + Cloudflare D1** (tanpa batas egress bandwidth).

**Prinsip arsitektur — Zero-Server-Storage & Zero-Egress-Fee:**  
Byte file asli **tidak pernah tersimpan** di Cloudflare. Browser peserta mengunggah potongan data (chunk `8 MiB` via XHR `PUT`) langsung ke sesi *resumable upload* Google Drive, sementara pemutaran video dan thumbnail diproksi lewat Cloudflare Pages Functions.

---

## Fitur Utama

### Halaman Publik (`/` & `/gallery`)
- **Upload Tanpa Login via QR (`/`):** Peserta memindai kode QR acara untuk membuka halaman upload dengan kode akses dan sesi acara terisi otomatis.
- **Galeri & Pemutar Media Publik (`/gallery`):** Menggunakan kode akses yang sama dengan halaman upload. Peserta dapat melihat foto (*lightbox* + zoom), memutar video (*streaming*), dan berpindah bolak-balik antara halaman **Upload** dan **Galeri**.
- **Kontrol Download Publik:** Admin dapat mengaktifkan atau mematikan izin download file asli untuk pengunjung galeri kapan saja.

### Panel Admin (`/admin/*`)
- **Media Library (`/admin/media`):** Jelajah folder acara, pencarian, filter tipe, urutan, tampilan grid/daftar, pratinjau foto, pemutar video streaming, download file asli, buat folder, ubah nama, pindahkan, dan hapus item.
- **Sesi Acara & Kode QR (`/admin/collections`):** Buat sesi (otomatis membuat subfolder Drive), ubah nama sesi & folder Drive, aktif/nonaktifkan sesi, hapus sesi beserta foldernya, serta tampilkan/unduh PNG **Kode QR per Sesi** maupun **Kode QR Utama**.
- **Pengaturan (`/admin/settings`):** Hubungkan Google Drive (OAuth 2.0 + *auto-refresh* token), toggle buka/tutup **Upload Publik**, toggle **Galeri Publik** & **Izinkan Download Publik**, atur kode akses, batas ukuran maksimal, ekstensi, dan ID/URL Folder Utama Drive.

---

## Arsitektur (100% Cloudflare + Google Drive)

```text
Peserta (Browser) ──── XHR PUT (8 MiB chunks) ────► Google Drive (Storage Asli)
       │                                                     ▲
       ▼                                                     │ Drive API v3
Cloudflare Pages (Static SPA + /api/* Functions) ────────────┘
       └── Binding `DB` ─────────► Cloudflare D1 (SQLite: settings, collections, uploads)
```

---

## Teknologi

| Lapisan | Teknologi |
| --- | --- |
| Frontend | React 18, TypeScript (strict), Vite 6, Tailwind CSS 3, React Router 6 |
| Ikon & QR | `lucide-react`, `qrcode` |
| Backend & Streaming Proxy | Cloudflare Pages Functions (`functions/api/[[route]].ts`) |
| Database | Cloudflare D1 (SQLite serverless, `d1/schema.sql`) |
| Auth | Admin JWT (HMAC-SHA256) & Token Sesi Galeri (HMAC-SHA256) |
| Storage Media | Google Drive API v3 |

---

## Panduan Deploy di Cloudflare Pages + D1

### 1. Buat Database Cloudflare D1
1. Buka **Cloudflare Dashboard → Storage & Databases → D1 SQL Database → Create**.
2. Beri nama mis. `ukm-media-db`.
3. Jalankan skema [d1/schema.sql](d1/schema.sql) lewat **Console** D1 di dashboard, atau via Wrangler CLI:
   ```bash
   npx wrangler d1 execute ukm-media-db --remote --file=d1/schema.sql
   ```

### 2. Hubungkan Repo ke Cloudflare Pages
1. **Workers & Pages → Create → Pages → Connect to Git** → pilih repository ini.
2. **Build command:** `npm run build` · **Output directory:** `dist`.
3. Di proyek Pages → **Settings → Bindings → Add → D1 database**:
   - **Variable name:** `DB`
   - **D1 database:** `ukm-media-db`
4. Di **Settings → Variables and Secrets (Production)**, tambahkan:

| Variabel | Keterangan |
| --- | --- |
| `ADMIN_EMAIL` | Email login admin (mis. `admin@ukmpk.web.id`) |
| `ADMIN_PASSWORD` | Kata sandi login admin (simpan sebagai **Secret**) |
| `JWT_SECRET` | String acak minimal 32 karakter untuk menandatangani token sesi (simpan sebagai **Secret**) |
| `GOOGLE_CLIENT_ID` | OAuth 2.0 Client ID (Web application) dari Google Cloud |
| `GOOGLE_CLIENT_SECRET` | OAuth 2.0 Client Secret (simpan sebagai **Secret**) |
| `GOOGLE_REDIRECT_URI` | `https://<domain-anda>/admin/settings/drive/callback` |
| `ALLOWED_ORIGIN` *(opsional)* | `https://<domain-anda>` (default mengikuti origin request) |

### 3. Google Cloud Console
1. Aktifkan **Google Drive API**.
2. Di **Google Auth Platform → Audience**, pastikan status aplikasi **In production (Published)** agar *refresh token* tidak kedaluwarsa tiap 7 hari.
3. Di **Credentials → OAuth Client ID (Web)**, tambahkan **Authorized redirect URI**:
   ```text
   https://<domain-anda>/admin/settings/drive/callback
   ```

### 4. Konfigurasi Awal
1. Buka `https://<domain-anda>/admin/login` dan masuk dengan `ADMIN_EMAIL` + `ADMIN_PASSWORD`.
2. Buka **Pengaturan** → klik **Hubungkan** Google Drive → masukkan ID/URL **Folder Utama Drive** → isi **Kode Akses Upload** → aktifkan **Status Upload Publik** & **Status Galeri Publik** → simpan.
3. Buka **Sesi Acara** → buat sesi acara → cetak/bagikan **Kode QR**.

---

## Pengembangan Lokal

```bash
npm install
npm run build

# Salin .dev.vars.example menjadi .dev.vars lalu isi nilainya
# Inisialisasi D1 lokal:
npx wrangler d1 execute ukm-media-db --local --file=d1/schema.sql

# Jalankan frontend + Pages Functions lokal di http://localhost:8788:
npx wrangler pages dev dist --d1=DB=ukm-media-db
```

---

## Catatan Keamanan

- **Zero-Server-Storage:** File asli peserta langsung dikirim ke Google Drive tanpa transit di Cloudflare.
- **Root Containment:** Setiap operasi media memverifikasi item berada di dalam `drive_root_folder_id` (maksimal 12 tingkat `parents`) dan memblokir penghapusan/pengubahan folder utama.
- **Auth & Token Aman:** Login admin memakai perbandingan konstan (*constant-time*) dan JWT bertanda tangan HMAC-SHA256; galeri publik memakai token sesi HMAC sementara (2 jam) yang otomatis hangus jika kode akses diganti atau galeri dimatikan.
