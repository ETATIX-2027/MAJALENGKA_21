# Konfigurasi EmailJS — E-Ticket MAJALENGKA HALF MARATHON 21.1

Panduan lengkap menghubungkan **EmailJS** dengan Supabase Edge Functions:
membuat akun, membangun template email premium, mengisi secrets, dan menguji
pengiriman dengan data dummy.

> Seluruh pengiriman email dilakukan **100% server-side** dari Edge Functions
> (REST API EmailJS). `EMAILJS_PRIVATE_KEY` hanya hidup di secrets Supabase —
> tidak pernah di HTML/JS frontend, GitHub, maupun Vercel.

---

## 1. Buat Akun & Email Service

1. Daftar/login di [emailjs.com](https://www.emailjs.com) (free tier: 200
   email/bulan, 2 template — cukup untuk memulai).
2. Menu **Email Services → Add New Service**.
3. Pilih provider penerima Anda:
   - **Gmail** — praktis untuk uji coba (batas harian ~500 email/kirim).
   - **Custom SMTP / EmailLavr / Brevo, dll.** — untuk produksi dengan domain
     sendiri (disarankan agar deliverability bagus).
4. Klik **Connect Account** → selesaikan otorisasi → **Create Service**.
5. Salin **Service ID** (format `service_xxxxxxxx`).

## 2. Buat Template #1 — E-Ticket (WAJIB)

1. Menu **Email Templates → Create New Template**.
2. Pilih Service dari langkah 1.
3. Isi **Name**: `E-Ticket Majalengka HM 21.1`.
4. Isi **Subject** (boleh memakai variabel):
   ```
   E-Ticket {{ticket_number}} — {{event_name}}
   ```
5. Isi **Content**: buka
   [`email-templates/emailjs-e-ticket-template.html`](../email-templates/emailjs-e-ticket-template.html)
   → salin seluruh kode → tempel di kolom Content.
6. (Opsional) Set **To Email** default = `{{to_email}}` — sistem mengirim
   penerima eksplisit, jadi field ini hanya cadangan tampilan.
7. **Save** → salin **Template ID** (format `template_xxxxxxxx`).

### Daftar variabel template E-Ticket

Semua variabel dikirim otomatis oleh Edge Function `dispatch-deliveries`
(nilai sudah di-escape HTML server-side):

| Variabel | Sumber data | Contoh nilai |
|---|---|---|
| `{{to_name}}` | `registrations.full_name` | `Rani Kusumawati` |
| `{{to_email}}` | `registrations.email` | `rani@email.com` |
| `{{event_name}}` | konstanta event | `MAJALENGKA HALF MARATHON 21.1` |
| `{{registration_number}}` | `registrations.registration_number` | `MHM27-00042` |
| `{{ticket_number}}` | `tickets.ticket_number` | `TKT-MHM27-00042` |
| `{{category_name}}` | `categories.name` | `Half Marathon Open` |
| `{{payment_status}}` | status pembayaran | `Confirmed — Pembayaran Terverifikasi` |
| `{{event_date}}` | konstanta event | `Minggu, 18 Juli 2027` |
| `{{event_location}}` | konstanta event | `Majalengka Kota` |
| `{{qr_code_url}}` | signed URL QR PNG (`e-tickets` bucket) | `https://…token=…` |
| `{{download_url}}` | signed URL PDF e-ticket | `https://…token=…` |
| `{{organizer_name}}` | konstanta event | `Panitia MAJALENGKA HALF MARATHON 21.1 — DitiketinAja` |
| `{{support_email}}` | konstanta event / secret `EVENT_SUPPORT_EMAIL` | `admin@ditiketinaja.com` |
| `{{bib_name}}` | `registrations.bib_name` | `RANI 21` |
| `{{jersey_size}}` | `registrations.jersey_size` | `M` |
| `{{support_phone}}` | konstanta event | `+62 811-2344-742` |
| `{{support_whatsapp}}` | konstanta event | `https://wa.me/628112344742` |
| `{{logo_url}}` | bucket `public-assets` (diunggah otomatis backend) | `https://…/logo-putih.png` |
| `{{website}}` `{{instagram_url}}` `{{tiktok_url}}` | konstanta event | tautan resmi |

Jaminan: nilai kosong ditangani fallback (`"-"` / nilai default) — template
tidak pernah menampilkan variabel kosong; data peserta lain tidak mungkin
terkirim (1 payload = 1 peserta, dibaca dari database).

### QR Code di email

- Gambar QR di-host di bucket **privat** `e-tickets` dan dibagikan via
  **signed URL** dengan masa berlaku `TICKET_LINK_TTL_HOURS` (default 168 jam).
- Isi QR: `…/functions/v1/verify-ticket?t=<token>` — hanya token acak 64-hex,
  **tanpa data pribadi peserta**. Dipindai panitia saat check-in → respons
  server-side `{"valid":true,…}`.

## 3. Buat Template #2 — Notifikasi Umum (OPSIONAL)

Template ini dipakai untuk email **penolakan pembayaran** (ke peserta) dan
**pendaftaran baru** (ke admin). Tanpa template ini, kedua notifikasi tercatat
`failed` dengan pesan jelas — alur utama tetap jalan.

1. **Email Templates → Create New Template** → Service sama.
2. **Name**: `Notifikasi Umum MHM 21.1`, **Subject**: `{{subject}}`.
3. **Content**: tempel dari
   [`email-templates/emailjs-generic-notification-template.html`](../email-templates/emailjs-generic-notification-template.html).
4. **Save** → salin Template ID.

Variabel: `{{to_name}}`, `{{to_email}}`, `{{event_name}}`, `{{subject}}`,
`{{message_html}}` (HTML dibangun server-side dari data tervalidasi).

## 4. Set Secrets Supabase

**Cara tercepat** (nilai akun Anda sudah terisi otomatis): jalankan dua skrip
siap-pakai di root proyek:

```bash
bash setup-emailjs.sh    # isi 1 baris Private Key dulu → pasang semua secrets
bash verify-emailjs.sh   # verifikasi TANPA mengirim email (probe template palsu)
```

Cara manual (setara):

```bash
supabase link --project-ref vxpeicwcyyfrrsfkdclp

supabase secrets set EMAILJS_PUBLIC_KEY=xxxxxxxxxxxxxxxxxxxx
supabase secrets set EMAILJS_PRIVATE_KEY=xxxxxxxxxxxxxxxxxxxx
supabase secrets set EMAILJS_SERVICE_ID=service_xxxxxxxx
supabase secrets set EMAILJS_TEMPLATE_ID=template_xxxxxxxx
supabase secrets set EMAILJS_TEMPLATE_ID_GENERIC=template_yyyyyyyy   # opsional

# Opsional:
supabase secrets set TICKET_LINK_TTL_HOURS=168
supabase secrets set EVENT_SUPPORT_EMAIL=panitia@domainanda.com
supabase secrets set WHATSAPP_API_URL="https://api.fonnte.com/send"
supabase secrets set WHATSAPP_API_TOKEN=TOKEN-ANDA
```

Lalu deploy ulang tidak diperlukan — secrets terbaca runtime.

> `EMAILJS_PUBLIC_KEY` aman dilihat, tetapi tetap cukup disimpan di server:
> frontend tidak membutuhkan satu pun kredensial EmailJS.
> Kedua skrip di atas sengaja di-block dari Git oleh `.gitignore` — jangan
> di-commit karena berisi nilai akun Anda.

## 5. Kapan Email Terkirim?

| Peristiwa | Penerima | Template |
|---|---|---|
| Pembayaran dikonfirmasi admin | Email peserta | E-Ticket (wajib) |
| Pembayaran dikonfirmasi admin | WhatsApp peserta | (opsional, provider WA) |
| Kirim ulang / retry (dashboard) | Email + WhatsApp peserta | E-Ticket |
| Pembayaran ditolak | Email peserta | Notifikasi umum (opsional) |
| Pendaftaran baru | Email admin (`admin_settings`) | Notifikasi umum (opsional) |

## 6. Perilaku Bila Belum Dikonfigurasi

Sistem **tidak pernah memalsukan status terkirim**:

- Baris `ticket_deliveries` berstatus `failed` dengan pesan
  `"EMAILJS_… belum dikonfigurasi"` / `"EmailJS 401: …"`.
- Admin tetap bisa mengunduh PDF dari dashboard dan menekan
  **"Kirim ulang"** setelah secrets diisi.
- Konfirmasi pembayaran, penerbitan tiket, dan PDF tetap berjalan normal.

## 7. Uji dengan Data Dummy (WAJIB sebelum produksi)

> Jangan menguji template dengan data pribadi peserta sungguhan.

1. **Pratinjau lokal** — buka
   [`email-templates/preview/e-ticket-preview.html`](../email-templates/preview/e-ticket-preview.html)
   di browser (Chrome + lebar jendela 600px dan 375px) untuk melihat tampilan
   desktop/mobile dengan data dummy.
2. **Uji di EmailJS** — pada halaman template, isi kolom *To Email* dengan
   alamat email Anda sendiri, isi *Params* dengan nilai dummy:
   ```
   to_name=Rani Kusumawati (DUMMY)
   to_email=alamat@email.anda
   event_name=MAJALENGKA HALF MARATHON 21.1
   registration_number=MHM27-00001
   ticket_number=TKT-MHM27-00001
   category_name=Half Marathon Open (DUMMY)
   payment_status=Confirmed — Pembayaran Terverifikasi
   event_date=Minggu, 18 Juli 2027
   event_location=Majalengka Kota
   qr_code_url=https://example.com/qr.png
   download_url=https://example.com/e-ticket.pdf
   organizer_name=Panitia MAJALENGKA HALF MARATHON 21.1
   support_email=admin@ditiketinaja.com
   ```
   → **Test send**.
3. **Cek tampilan** di: Gmail (desktop/web), Gmail (Android/iOS), Outlook
   (web), dan Apple Mail. Pastikan: header navy-gold tampil, tabel detail
   terbaca, QR tidak terpotong, tombol DOWNLOAD mengarah ke tautan dummy.
4. **Uji alur nyata end-to-end** (setelah secrets diisi): daftar dengan data
   dummy → verifikasi admin → konfirmasi → email masuk ke kotak dummy →
   klik tombol → PDF terunduh → pindai QR → `{"valid":true}`.
5. **Uji kegagalan** (opsional): set `EMAILJS_TEMPLATE_ID` salah → konfirmasi
   → status kirim `failed` + pesan `EmailJS 400…` di halaman E-Ticket →
   perbaiki → **Kirim ulang** → `sent`.

## 8. Batas & Catatan

- EmailJS free tier: **200 email/bulan** — 1 konfirmasi = 1 email (WA tidak
  memakai kuota EmailJS). Pantau di dashboard EmailJS.
- Status `sent` di database HANYA ditulis bila EmailJS membalas HTTP 200 —
  request terkirim ≠ dianggap sukses.
- Kirim idempoten: antrean di-claim atomik (`queued → sending`), sehingga
  dispatch ganda/cron tumpang tindih tidak mengirim email dua kali.
- Tautan unduh di email berbatas waktu (default 7 hari). Peserta tetap bisa
  membuka halaman konfirmasi pendaftarannya (magic-link) yang menghasilkan
  tautan unduh segar setiap kali dibuka.
