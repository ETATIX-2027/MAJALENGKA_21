# Laporan Audit & Pengujian — MAJALENGKA HALF MARATHON 21.1
## Rekonstruksi sistem EmailJS + E-Ticket (Desember 2026)

Dokumen ini merangkum: (1) hasil audit ZIP asli, (2) daftar perubahan yang
dilakukan beserta alasannya, (3) hasil pengujian nyata yang dijalankan, dan
(4) batasan yang jujur harus diketahui pemilik proyek.

---

## 1. HASIL AUDIT ZIP ASLI

### 1.1 Yang sudah BAIK (dipertahankan)

| Komponen | Temuan |
|---|---|
| Fondasi visual situs | Identitas navy/gold, tipografi Titillium Web, seluruh aset, 13 halaman publik, responsive — **utuh, tidak diubah** |
| Migrasi `0001_init.sql` | Skema 8 tabel + RLS total + bucket privat + sequence — desain aman & benar |
| 9 Edge Functions | Struktur, validasi input, otorisasi `requireAdmin()` server-side — solid |
| Anti-duplikasi | `id_number` UNIQUE, `tickets.registration_id` UNIQUE, konfirmasi atomik `WHERE status='pending'` |
| Magic-link success.html | Token akses disimpan sebagai SHA-256 hash — pola benar |
| Admin dashboard | Statistik, filter, paginasi, signed URL bukti, log aktivitas — berfungsi |
| PDF e-ticket | pdf-lib + QR server-side — berfungsi, hanya footer perlu dilengkapi |

### 1.2 TEMUAN PENTING (yang memicu rekonstruksi)

| # | Temuan | Dampak | Status |
|---|---|---|---|
| A1 | **Penyedia email adalah Resend, bukan EmailJS** — bertentangan dengan permintaan inti | E-ticket tidak dapat dikirim via EmailJS tanpa penulisan ulang | ✅ Diperbaiki: `notify.ts` ditulis ulang sebagai klien REST EmailJS server-side |
| A2 | Template email e-ticket versi dasar: tanpa QR di badan email, tanpa info event/race-day, tanpa footer penyelenggara/media sosial, tanpa preheader | Email kurang profesional & informasi peserta tidak lengkap | ✅ Template premium 7 seksi (header→footer), tabel HTML + CSS inline, tanpa JS |
| A3 | Antrean kirim tanpa claim atomik — dispatch ganda (admin + cron) dapat mengirim email dua kali | Spam peserta; retry tidak idempoten | ✅ `queued → sending` claim atomik di `deliver.ts` |
| A4 | `processQueuedDeliveries` dipanggil tanpa try/catch di `admin-confirm-payment`; kegagalan provider dapat menggagalkan konfirmasi | Tiket bisa "tersimpan" tapi respons 500 ke admin | ✅ Dibungkus best-effort; kegagalan tercatat, konfirmasi tetap sukses |
| A5 | Status pengiriman hanya `queued/sent/failed` (tanpa `sending`) — tidak ada cara melihat kirim sedang berjalan | Observabilitas antrean terbatas | ✅ Migrasi 0002 menambah `sending` |
| A6 | `tickets` tanpa status (`generated/ready/revoked`) — tiket dicabut tidak bisa ditolak saat check-in | Celah keamanan check-in | ✅ Kolom `status` + cek `revoked` di `verify-ticket` |
| A7 | Peserta tidak punya tombol unduh e-ticket di success.html (hanya admin yang bisa unduh) | UX peserta kurang; bergantung email | ✅ `get-registration` membuat signed URL segar; success.js merender tombol **UNDUH E-TICKET (PDF)** |
| A8 | Retry (`resend-ticket`) selalu INSERT baris antrean baru → riwayat menumpuk duplikat | Audit kirim berisik | ✅ Retry pada baris yang sama (`attempts` menaik); insert hanya bila kanal belum ada |
| A9 | `notify.ts` menyimpan token tiket lama, tidak dipakai | Dead code | ✅ Dihapus |
| A10 | Email penolakan & notifikasi admin memakai template email hard-coded di dalam Edge Function | Tidak dapat dikustomisasi tanpa deploy ulang | ✅ Dipindah ke template EmailJS generik + builder HTML server-side yang di-escape |
| A11 | `docs/EMAIL_WHATSAPP.md` (Resend) tidak lagi relevan | Dokumentasi menyesatkan | ✅ Diganti `docs/EMAILJS_SETUP.md` |

### 1.3 Hal yang sengaja DIPERTAHANKAN

- Turnstile sitekey placeholder & `csrfToken` di `config.js` (tidak dipakai alur
  peserta; mengubahnya tanpa data valid justru menambah risiko).
- Tombol "Pesan tiket" 2 event lain (ColouRun, RUN OCAN) tetap menunjuk endpoint
  asli — di luar lingkup.
- Formulir kontak/login penyelenggara di `pages/` tetap placeholder situs asli.

---

## 2. RINGKASAN PERUBAHAN FILE

| File | Perubahan |
|---|---|
| `supabase/functions/_shared/notify.ts` | **Ditulis ulang total**: klien REST EmailJS (`api.emailjs.com/api/v1.0/email/send`) + validasi payload + escape + builder 20+ variabel template + WhatsApp + template HTML generik |
| `supabase/functions/_shared/deliver.ts` | Ditulis ulang: claim atomik antrean, signed URL segar (TTL), QR PNG ensure, kegagalan jujur per kanal |
| `supabase/functions/_shared/ticket-pdf.ts` | Footer penyelenggara + email dukungan; ekspor `buildQrPng()` & `logoPngBytes()` |
| `supabase/functions/_shared/event.ts` | Konstanta penyelenggara (nama/email/telepon/WA/media sosial/website — dari halaman resmi situs) + TTL tautan + URL logo publik + secret `EVENT_SUPPORT_EMAIL` |
| `supabase/functions/admin-confirm-payment/index.ts` | Upload PDF + QR PNG + logo publik; status tiket `ready`; dispatch dibungkus aman; respons diperluas |
| `supabase/functions/resend-ticket/index.ts` | Retry pada baris yang sama; insert kanal hanya bila belum ada; blokir tiket revoked |
| `supabase/functions/admin-reject-payment/index.ts` | Email penolakan via template generik EmailJS |
| `supabase/functions/create-registration/index.ts` | Notifikasi admin via template generik |
| `supabase/functions/get-registration/index.ts` | + `ticket_download_url` (signed URL segar, hanya tiket siap & tidak revoked) |
| `supabase/functions/verify-ticket/index.ts` | + tolak tiket `revoked` |
| `supabase/migrations/0002_emailjs_delivery.sql` | **BARU**: status `sending`, status tiket, `qr_path`, bucket publik `public-assets`, indeks |
| `email-templates/emailjs-e-ticket-template.html` | **BARU**: template e-ticket premium (13 variabel inti + 9 pelengkap) |
| `email-templates/emailjs-generic-notification-template.html` | **BARU**: template notifikasi umum |
| `email-templates/preview/*` | **BARU**: pratinjau dummy (QR & logo nyata) untuk uji tampilan |
| `js/success.js` | + tombol UNDUH E-TICKET (PDF) saat tiket siap |
| `.env.example` | **Ditulis ulang**: blok EmailJS + WhatsApp opsional + TTL |
| `config/config.js`, `admin/settings.html` | Komentar/teks Resend → EmailJS (perubahan teks saja) |
| `README.md`, `docs/*` | Diperbarui menyeluruh untuk alur EmailJS |

Tidak ada perubahan pada: `index.html`, `form.html` (markup), `success.html` (markup), seluruh `pages/`, `css/`, `assets/`, `js/app.js`, `js/components.js`, `js/registration.js`, `js/vendor/`, `admin/*` lainnya — **identitas visual & struktur situs utuh**.

---

## 3. HASIL PENGUJIAN NYATA

Pengujian dijalankan di sandbox (Node 24, pdf-lib 1.17.1 + qrcode 1.5.4 +
supabase-js 2 — paket versi sama dengan Edge Functions). Modul Edge Function
asli (TypeScript) **dimuat langsung** — tidak salin-tempel kode.

### 3.1 Unit & integrasi (mock provider)

| Suite | Cakupan | Hasil |
|---|---|---|
| `validate.ts` | normalisasi telepon 62xxx, validasi seluruh field, sanitasi kontrol, SHA-256 dikenal, token 64-hex unik | **10/10 ✓** |
| `notify.ts` (klien EmailJS) | endpoint benar, payload (user_id/service/template/accessToken), private key hanya di bodi server, escape HTML, 401→failed jujur, exception→failed, payload kosong DITOLAK sebelum kirim, fallback nilai kosong, template generik, anti HTML-injection, WhatsApp | **10/10 ✓** |
| `deliver.ts` (antrean) | happy path 2 kanal terkirim + QR diunggah, **idempotensi dispatch kedua = 0 kirim**, 401→failed+pesan, PDF hilang→failed, **unggah QR gagal → email TIDAK dikirim (tanpa sukses palsu)**, baris sent/failed lama tidak diproses ulang | **6/6 ✓** |
| `ticket-pdf.ts` | PDF valid (dibaca ulang pdf-lib: 1 halaman, judul, ukuran A5-landscape), PNG QR valid, PNG logo valid, teks non-Latin tidak crash | **5/5 ✓** |

### 3.2 Alur end-to-end (9 fungsi + DB mock + provider mock)

| # | Skenario | Hasil |
|---|---|---|
| 1 | Pendaftaran valid → pending + token akses + token unggah | ✓ |
| 2 | Kategori tak dikenal → 400 | ✓ |
| 3 | Nomor identitas dobel → 409 (anti-duplikasi) | ✓ |
| 4 | Konfirmasi tanpa JWT admin → **401** (otorisasi server-side) | ✓ |
| 5 | Konfirmasi → tiket `TKT-MHM27-00001` status `ready`, PDF `%PDF-` tersimpan, QR PNG + logo publik terunggah, 2 kanal antrean, **email terkirim dengan 13 variabel terisi** | ✓ |
| 6 | Konfirmasi kedua → `already_confirmed`, **0 tiket baru, 0 kirim ulang** (idempoten) | ✓ |
| 7 | get-registration token sah → status confirmed + `ticket_download_url` signed | ✓ |
| 8 | get-registration token salah → **403** | ✓ |
| 9 | verify-ticket token QR sah → `valid:true` | ✓ |
| 10 | verify-ticket token acak → `valid:false` | ✓ |
| 11 | **Provider EmailJS error 500 → konfirmasi tetap 200/sukses**, baris email `failed` + pesan `EmailJS 500` | ✓ |
| 12 | **Retry (resend) → baris failed menjadi sent, attempts ≥2, tanpa tiket baru** | ✓ |
| 13 | resend tanpa JWT → 401 | ✓ |
| 14 | Token akses peserta lain → 403 (isolasi data) | ✓ |

**Total: 14/14 ✓**

### 3.3 Template email (data dummy — bukan data peserta)

- Substitusi 20+ variabel `{{…}}` pada template: SEMUA terisi (tidak ada
  variabel kosong yang lolos — dicek otomatis di harness).
- Pratinjau dirender di browser nyata (Chromium headless):
  - **Desktop 1440px**: kartu 600px, logo termuat 96px, QR termuat 200px
    (naturalWidth terverifikasi), tombol DOWNLOAD 388px, tanpa horizontal
    overflow, header navy + aksen gold terverifikasi per-piksel.
  - **Mobile 375px**: tanpa overflow (`scrollWidth=375`), QR & CTA tetap
    proporsional, header navy utuh.
  - Konsol browser: **0 error JavaScript**.
- Struktur template: tabel `role="presentation"` + CSS inline + fallback
  `@media` + VML button untuk Outlook desktop + preheader — tanpa JavaScript
  di dalam email.
- Email generik (penolakan): variabel subject/message_html terverifikasi,
  anti-injection (nama/alasan di-escape).

### 3.4 Situs web (sebelum vs sesudah — tidak boleh berubah tampilan)

| Halaman | Pemeriksaan | Hasil |
|---|---|---|
| index.html | judul, hero, **6 tombol "Daftar"** tetap berfungsi, konsol bersih | ✓ |
| form.html?category=10K Open | wizard 3 tahap, label kategori & harga `Rp 250.000` | ✓ |
| success.html (token invalid) | "DATA TIDAK DITEMUKAN" + "TAUTAN TIDAK VALID" (tanpa kebocoran data) | ✓ |
| admin/login.html | form termuat, klien Supabase siap | ✓ |
| Mobile 375px | tanpa horizontal overflow di halaman utama | ✓ |

### 3.5 Struktur & kebersihan kode

- 9/9 Edge Functions termuat tanpa error di runtime uji.
- `node --check` lulus untuk seluruh JS yang diubah.
- Migrasi 0002: tanda kurung seimbang, 4 blok `DO $$` terpasangan, constraint
  & kolom idempoten (aman dijalankan berulang).

---

## 4. YANG TIDAK DAPAT DIUJI DI SANDBOX (batas jujur)

1. **Pengiriman EmailJS nyata** — butuh akun & template Anda (free tier 200
   email/bln). Semua panggilan diuji dengan mock yang memverifikasi bentuk
   request persis API resmi; tinggal set secrets & uji sekali dari dashboard
   EmailJS (panduan: `docs/EMAILJS_SETUP.md` §7).
2. **Supabase produksi** (RLS, Storage, Auth, deploy functions) — membutuhkan
   akses dashboard Anda; struktur skema & logika sudah diverifikasi lokal.
3. **Gmail/Outlook asli** — tampilan diverifikasi di Chromium + aturan
   kompabilitas (tabel inline); pengujian final di klien asli tetap disarankan
   sesuai §7 panduan.
4. QR pada PDF telah dibuat nyata (pustaka sama), namun pemindaian kamera fisik
   hanya bisa dilakukan setelah fungsi dideploy.

---

## 5. CARA MENJALANKAN ULANG PENGUJIAN

Harness uji berada di luar ZIP final (folder kerja sandbox). Untuk regresi
mandiri, cukup:

1. Deploy migrasi + functions + secrets (README).
2. Uji manual end-to-end: daftar dummy → verifikasi → konfirmasi → email masuk
   → unduh PDF → pindai QR → `{"valid":true,...}`.
3. Uji kegagalan: kosongkan `EMAILJS_TEMPLATE_ID` sementara → konfirmasi harus
   tetap sukses & antrean `failed` dengan pesan jelas → isi ulang → "Kirim
   ulang" dari halaman E-Ticket → `sent`.
