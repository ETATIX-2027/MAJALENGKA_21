# Edge Functions — Referensi Teknis

Seluruh kode berada di `supabase/functions/`. Runtime: Deno (standar Supabase).
Deploy: `supabase functions deploy <nama>` (lihat SUPABASE_SETUP.md).

## Ringkasan

| Fungsi | Akses | Fungsi |
|---|---|---|
| `create-registration` | Publik (POST) | Validasi + simpan pendaftaran, terbitkan token akses & token unggah |
| `attach-proof` | Publik + token unggah | Validasi berkas di storage, catat `payment_proofs`, hanguskan token |
| `get-registration` | Publik + token akses | Data pendaftaran milik pemegang token (untuk success.html) |
| `verify-ticket` | Publik (GET `?t=`) | Validasi QR e-ticket untuk panitia check-in |
| `admin-confirm-payment` | Admin (JWT) | Konfirmasi atomik + terbitkan tiket + PDF + antrean kirim |
| `admin-reject-payment` | Admin (JWT) | Tolak + alasan + email peserta + log |
| `admin-update-settings` | Admin (JWT) | Simpan admin_settings yang diizinkan |
| `resend-ticket` | Admin (JWT) | Antre ulang pengiriman tiket + retry baris failed (tanpa tiket baru) |
| `dispatch-deliveries` | Admin (JWT) / cron | Proses antrean email & WhatsApp |

## Modul bersama (`_shared/`)

| File | Isi |
|---|---|
| `cors.ts` | Header CORS + helper JSON |
| `supabase.ts` | Klien service-role & publik |
| `admin-auth.ts` | `requireAdmin()` — verifikasi JWT + tabel `admin_users`; `logActivity()` |
| `validate.ts` | Validasi/normalisasi input (telepon 62xxx, email, BIB, dll.), `sha256Hex`, `secureToken` |
| `notify.ts` | Klien REST EmailJS (server-side) + WhatsApp + variabel template e-ticket |
| `deliver.ts` | `processQueuedDeliveries()` — mesin antrean pengiriman (claim atomik) |
| `ticket-pdf.ts` | Pembuatan PDF e-ticket (pdf-lib) + QR PNG (qrcode) + logo |
| `event.ts` | Konstanta event + URL verifikasi QR + TTL tautan |

## Detail Alur

### Pendaftaran peserta (3 langkah)

```
form.html
  │ 1. POST create-registration {data diri+lomba}
  │    ← {registration_id, registration_number, access_token, upload_token}
  │ 2. POST {SUPABASE_URL}/storage/v1/object/payment-proofs/{reg_id}/{file}
  │    (anon key; kebijakan storage hanya izinkan folder UUID registrasi sah)
  │ 3. POST attach-proof {registration_id, upload_token}
  │    server memeriksa berkas benar-benar ada, ukuran ≤5MB, ekstensi sah
  └── redirect success.html?reg=<id>&key=<access_token>
```

- `upload_token` sekali pakai, kedaluwarsa 1 jam, disimpan sebagai hash.
- `access_token` (magic-link) disimpan sebagai hash — hanya dikirim sekali ke
  browser peserta yang baru mendaftar.

### Konfirmasi admin (idempoten)

```
admin klik "Konfirmasi"
  → POST admin-confirm-payment {registration_id}  (JWT admin)
  → requireAdmin(): JWT sah? UID ada di admin_users?
  → UPDATE registrations SET status='confirmed' WHERE id=? AND status='pending'
    (0 baris = sudah diproses → kembalikan tiket existing, TIDAK duplikat)
  → INSERT tickets (nomor & qr_token dari sequence/database, status 'generated')
  → buildTicketPdf()  → upload e-tickets/{ticket_number}.pdf
  → buildQrPng()      → upload e-tickets/{ticket_id}-qr.png
  → logo acara        → upload public-assets/logo-putih.png (idempoten)
  → UPDATE tickets SET pdf_path, qr_path, status='ready'
  → INSERT ticket_deliveries (email + whatsapp, queued)
  → processQueuedDeliveries() best-effort (kegagalan TIDAK membatalkan konfirmasi)
  → INSERT admin_activity_logs
```

Klik berkali-kali / dua admin bersamaan tetap menghasilkan SATU tiket
(guard atomik `WHERE status='pending'` + UNIQUE `tickets.registration_id`).

### Pengiriman email (EmailJS) & WhatsApp

`processQueuedDeliveries()`:

1. Baris antrean di-**claim atomik** (`queued → sending`) — dispatcher ganda /
   cron tumpang tindih TIDAK mengirim email dua kali.
2. Signed URL segar dibuat untuk PDF unduhan + PNG QR (TTL dari
   `TICKET_LINK_TTL_HOURS`, default 168 jam).
3. Email dikirim via **REST API EmailJS** dengan private key server-side;
   penerima selalu dibaca dari database (`registrations.email`).
4. Status `sent` HANYA bila EmailJS membalas HTTP 200; selain itu `failed`
   dengan pesan aman (mis. `EmailJS 401: …`) + `attempts` bertambah.
5. Retry: tombol "Kirim ulang" / `resend-ticket` mengembalikan baris failed ke
   `queued` pada baris yang sama (riwayat & jumlah percobaan tetap utuh).

### Status data

- `registrations.status`: `pending` → `confirmed` | `rejected`
- `tickets.status`: `generated` → `ready` (PDF tersedia); `revoked` bila dicabut
- `ticket_deliveries.status`: `queued` → `sending` → `sent` | `failed`

## Environment (secrets Supabase)

| Nama | Wajib? | Keterangan |
|---|---|---|
| `SUPABASE_URL` | otomatis | Diisi platform |
| `SUPABASE_ANON_KEY` | otomatis | Diisi platform |
| `SUPABASE_SERVICE_ROLE_KEY` | otomatis | Diisi platform — JANGAN pernah diekspos ke klien |
| `EMAILJS_PUBLIC_KEY` | untuk email | Public Key akun EmailJS |
| `EMAILJS_PRIVATE_KEY` | untuk email | Private Key EmailJS — HANYA server-side |
| `EMAILJS_SERVICE_ID` | untuk email | ID Email Service |
| `EMAILJS_TEMPLATE_ID` | untuk email | ID template e-ticket (premium) |
| `EMAILJS_TEMPLATE_ID_GENERIC` | opsional | ID template notifikasi umum |
| `WHATSAPP_API_URL` | untuk WA | Endpoint provider (Cloud API/Fonnte/Wablas) |
| `WHATSAPP_API_TOKEN` | untuk WA | Token provider |
| `TICKET_LINK_TTL_HOURS` | opsional | TTL signed URL PDF/QR di email (default 168) |
| `VERIFY_BASE_URL` | opsional | Base URL QR verifikasi kustom |
| `EVENT_SUPPORT_EMAIL` | opsional | Email dukungan di footer email |

## Format Data Penting

- No. Registrasi: `MHM27-00001` (sequence PostgreSQL + trigger)
- No. Tiket: `TKT-MHM27-00001`
- `qr_token`: 64 karakter hex (`gen_random_bytes(32)`), isi QR =
  `{SUPABASE_URL}/functions/v1/verify-ticket?t={qr_token}`
- Nomor telepon di database selalu ternormalisasi `62xxxxxxxxxx`
