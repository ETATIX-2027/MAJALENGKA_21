# MAJALENGKA HALF MARATHON 21.1 — Website + Supabase + EmailJS

Website event **MAJALENGKA HALF MARATHON 21.1** (platform DitiketinAja) dengan
**backend penuh berbasis Supabase** dan **pengiriman e-ticket via EmailJS**:
pendaftaran peserta tersimpan di database, upload bukti pembayaran ke storage
privat, verifikasi admin, e-ticket PDF ber-QR terverifikasi server, email
premium ber-QR & tombol unduh bertanda tangan, serta antrean pengiriman email
(+ WhatsApp opsional) — **tanpa mengubah tampilan website asli sama sekali.**

---

## 1. Mulai Cepat (5 menit)

**Cara tercepat: buka [`MULAI-SINI.md`](MULAI-SINI.md)** — checklist "tinggal
pakai" dengan nilai akun EmailJS Anda sudah terpasang di dua skrip:

- `setup-emailjs.sh` — pasang semua secrets EmailJS (cukup isi 1 baris Private Key)
- `verify-emailjs.sh` — cek kesiapan akun TANPA mengirim email ke siapa pun

Situs berjalan sebagai file statis — buka `index.html` langsung, atau:

```bash
python3 -m http.server 8000
# buka http://localhost:8000/
```

> **Catatan:** sebelum migrasi Supabase dijalankan (langkah 2 di bawah),
> tombol "Konfirmasi Pembayaran" di form akan menampilkan pesan kesalahan yang
> jelas (bukan sukses palsu). Itu perilaku yang benar — sistem tidak pernah
> mensimulasikan keberhasilan.

## 2. Aktivasi Backend (WAJIB sebelum produksi)

Ikuti **[docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md)** — ringkasannya:

1. Jalankan `supabase/migrations/0001_init.sql` **dan**
   `supabase/migrations/0002_emailjs_delivery.sql` di Supabase SQL Editor.
2. Buat 1 akun admin di Authentication → Users (auto-confirm).
3. Daftarkan UID admin ke tabel `admin_users` (SQL disediakan).
4. Deploy 9 Edge Functions (`supabase functions deploy ...`).
5. Buat akun + template EmailJS (lihat `email-templates/`), lalu set secrets
   `EMAILJS_*` (opsional — tanpa ini email tercatat `failed` dengan pesan
   jelas, sistem tetap berfungsi; WhatsApp juga opsional).

## 3. Alur Sistem

```
Peserta                                  Server (Supabase + EmailJS)
───────                                  ──────────────────────────
index.html → pilih kategori
   → form.html (wizard 3 tahap)
        1. Data Diri (identitas, WA, email, alamat)
        2. Data Lomba (kategori otomatis, BIB, sizechart, jersey, kontak darurat)
        3. Pembayaran (ringkasan, QRIS, upload bukti, persetujuan)
   │
   ├─ POST create-registration ────────→ validasi + cek duplikat + rate limit
   │                                     → INSERT registrations (MHM27-xxxxx)
   ├─ upload bukti ────────────────────→ Storage privat payment-proofs/
   ├─ POST attach-proof ───────────────→ verifikasi berkas + catat payment_proofs
   └─ redirect success.html?reg&key ──→ get-registration (magic-link token)
                                          status: PENDING (bukan sukses bayar)

Admin (admin/login.html)
   ├─ Verifikasi Pembayaran ──────────→ admin-confirm-payment
   │     ✓ Konfirmasi                   → status CONFIRMED (atomik, idempoten)
   │                                     → tiket TKT-MHM27-xxxxx (status ready)
   │                                     → PDF + QR PNG → storage e-tickets/
   │                                     → antrean email (EmailJS) + WhatsApp
   │     ✕ Tolak + alasan ─────────────→ admin-reject-payment + email peserta
   ├─ E-Ticket ───────────────────────→ unduh PDF / kirim ulang / retry / riwayat
   └─ Semua aksi ─────────────────────→ admin_activity_logs (audit)

Email E-Ticket (EmailJS, 100% server-side):
   template premium → QR image + tombol DOWNLOAD (signed URL)
   → hanya "sent" bila EmailJS balas HTTP 200.

Check-in event: pindai QR → verify-ticket → {"valid":true, ...} (server-side)
```

## 4. Struktur Proyek

```
Majalengka/
├── index.html              ← halaman event (6 kategori tiket)
├── form.html               ← wizard pendaftaran 3 tahap → Supabase
├── success.html            ← konfirmasi dari data server (magic-link + unduh e-ticket)
├── pages/                  ← 13 halaman situs publik
├── admin/                  ← dashboard panitia (login, dashboard, pendaftar,
│                              verifikasi, e-ticket, pengaturan)
├── css/                    ← CSS asli situs (tidak diubah)
├── js/
│   ├── app.js              ← bundle asli situs (tidak diubah)
│   ├── components.js       ← sinkronisasi filter (tidak diubah)
│   ├── vendor/supabase.js  ← supabase-js v2 (self-hosted, tanpa CDN)
│   ├── supabase-client.js  ← inisialisasi klien + helper panggil Edge Function
│   ├── registration.js     ← logika form pendaftaran (submit nyata)
│   ├── success.js          ← logika halaman sukses (baca server + tombol unduh)
│   └── admin/admin-core.js ← guard, helper, kerangka dashboard
├── assets/                 ← gambar, font, ikon, QRIS, sizechart (asli)
├── config/config.js        ← URL + publishable key Supabase (aman publik)
├── email-templates/        ← TEMPLATE EMAILJS (siap tempel ke dashboard)
│   ├── emailjs-e-ticket-template.html        ← e-ticket premium (13+ variabel)
│   ├── emailjs-generic-notification-template.html ← notifikasi umum
│   └── preview/e-ticket-preview.html        ← pratinjau data dummy
├── supabase/
│   ├── migrations/0001_init.sql          ← skema + RLS + storage + seed
│   ├── migrations/0002_emailjs_delivery.sql ← status sending/tiket + QR + bucket logo
│   └── functions/          ← 9 Edge Functions (Deno) + modul bersama
├── docs/                   ← panduan lengkap (lihat di bawah)
├── .env.example            ← contoh variabel lingkungan (tanpa rahasia)
├── .gitignore
└── vercel.json             ← konfigurasi deploy Vercel
```

## 5. Dokumentasi

| Dokumen | Isi |
|---|---|
| [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md) | Migrasi SQL (2 file), buat admin, deploy functions, set secrets |
| [docs/EMAILJS_SETUP.md](docs/EMAILJS_SETUP.md) | Setup EmailJS lengkap: akun, service, template, variabel, secrets, uji dummy |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Push GitHub + deploy Vercel + checklist produksi |
| [docs/EDGE_FUNCTIONS.md](docs/EDGE_FUNCTIONS.md) | Referensi teknis 9 Edge Functions + alur idempotensi |
| [docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md) | Panduan pakai dashboard untuk panitia |
| [docs/AUDIT_TEST_REPORT.md](docs/AUDIT_TEST_REPORT.md) | Laporan audit & hasil pengujian |

## 6. Keamanan (ringkas)

- **RLS total**: anon tidak bisa membaca data peserta mana pun; admin hanya
  membaca; SEMUA penulisan melalui Edge Function (service role).
- **Service role key & EmailJS private key tidak pernah ada di frontend** —
  hanya di secrets Supabase; pengiriman email 100% server-side (REST EmailJS).
- **Magic-link**: data pendaftaran di success.html hanya bisa dibuka dengan
  token akses 64-hex (disimpan sebagai hash SHA-256). Tombol unduh e-ticket
  hanya muncul untuk pemegang token dan tiket berstatus `ready`.
- **Anti-duplikasi**: nomor identitas unik global, tiket unik per registrasi,
  konfirmasi atomik (klik ganda / dua admin aman).
- **Idempotensi kirim**: baris antrean di-claim atomik (`queued → sending`) —
  dispatch ganda/cron tumpang tindih tidak mengirim email dua kali.
- **Anti-spam**: maks 5 pendaftaran per email per jam; upload bukti hanya ke
  folder UUID registrasi sah; berkas divalidasi ulang server (ukuran dari
  metadata storage, bukan klaim klien).
- **QR aman**: token acak database 64-hex, tanpa data pribadi di dalam QR,
  diverifikasi server (`verify-ticket`); tiket `revoked` otomatis tidak lulus.
- **Audit**: setiap tindakan admin tercatat di `admin_activity_logs`, termasuk
  hasil pengiriman email & retry.
- **Email tidak dipalsukan**: status `sent` hanya ditulis bila EmailJS
  membalas HTTP 200 — request terkirim ≠ sukses.

## 7. Kredibilitas & Batasan

- Situs asli direkonstruksi dari ditiketinaja.com — tampilan, CSS, JS, dan
  aset tidak diubah (prinsip: frontend utuh, backend baru).
- Formulir login penyelenggara/kontak di `pages/` tetap placeholder situs
  asli (di luar lingkup alur peserta event ini).
- Tombol "Pesan tiket" pada 2 event lain (ColouRun, RUN OCAN) tetap menunjuk
  endpoint asli — hanya event MAJALENGKA HALF MARATHON 21.1 yang memiliki
  alur pendaftaran Supabase penuh.
- Email/WhatsApp tercatat `failed` (dengan alasan) sampai secrets provider
  diisi — tidak ada status terkirim palsu.
- Free tier EmailJS: 200 email/bulan, 2 template (cukup untuk template
  e-ticket + notifikasi umum).

---

© 2026 DitiketinAja — MAJALENGKA HALF MARATHON 21.1.
Font Titillium Web berlisensi OFL. supabase-js MIT.
