# MULAI-SINI.md — Checklist "Tinggal Pakai"

> File ini untuk Anda sendiri. Nilai akun EmailJS Anda **sudah terpasang**
> di `setup-emailjs.sh` dan `verify-emailjs.sh` (service `service_lu5ysl7`,
> template `template_kuc6wdx`, public key terisi).
> Ketiga file ini sengaja di-block dari Git (lihat `.gitignore`) — **jangan
> di-commit**.

---

## ⚠️ HANYA 2 HAL YANG MASIH PERLU ANDA (±2 menit, di akun EmailJS)

1. **Aktifkan akses API server-side**
   Buka <https://dashboard.emailjs.com/admin/account/security> → nyalakan
   **"API access from server-side environments"**.
   (Sudah diverifikasi 29 Des 2026: masih nonaktif → tanpa ini semua kirim
   email dari Edge Function ditolak HTTP 403.)

2. **Salin Private Key**
   Buka <https://dashboard.emailjs.com/admin/account> (bagian API Keys) →
   salin nilai **Private Key** (pasangan dari Public Key
   `HqSok5J6cbP8l9ToD` yang sudah terpasang) → sisipkan di `setup-emailjs.sh`.

---

## URUTAN PEMASANGAN (±15 menit)

### 1. Migrasi database (2 file SQL)
Supabase Dashboard → SQL Editor → New query → tempel & Run masing-masing:
1. Seluruh isi `supabase/migrations/0001_init.sql`
2. Seluruh isi `supabase/migrations/0002_emailjs_delivery.sql`

### 2. Buat akun admin
Authentication → Users → **Add user** (isi email+sandi admin Anda, centang
**Auto Confirm User**) → salin **UID** → jalankan di SQL Editor:

```sql
insert into public.admin_users (user_id, email)
values ('<UID-ADMIN>', 'email-admin-anda');
```

### 3. Deploy 9 Edge Functions

```bash
supabase link --project-ref vxpeicwcyyfrrsfkdclp
supabase functions deploy create-registration
supabase functions deploy attach-proof
supabase functions deploy get-registration
supabase functions deploy verify-ticket
supabase functions deploy admin-confirm-payment
supabase functions deploy admin-reject-payment
supabase functions deploy admin-update-settings
supabase functions deploy resend-ticket
supabase functions deploy dispatch-deliveries
```

### 4. Pasang secrets EmailJS (isi otomatis — tinggal 1 baris diedit)
Edit `setup-emailjs.sh` → isi `EMAILJS_PRIVATE_KEY` → jalankan:

```bash
bash setup-emailjs.sh
```

### 5. Verifikasi
```bash
bash verify-emailjs.sh
```
Harus berakhir **"✓ Kredensial valid & akses server-side AKTIF"**.
(Skrip ini sengaja memakai ID template palsu sehingga **tidak pernah
mengirim email ke siapa pun** — hanya mengetes gerbang API.)

### 6. Isi template `template_kuc6wdx` di dashboard EmailJS
<https://dashboard.emailjs.com/admin/templates> → template Anda:

| Field | Nilai |
|---|---|
| **To Email** | `{{to_email}}` |
| **Subject** | `E-Ticket {{ticket_number}} — {{event_name}}` |
| **Content** | Tempel SELURUH isi `email-templates/emailjs-e-ticket-template.html` (mulai `<table>` pertama — tanpa komentar HTML di atasnya) |

→ **Save**, lalu uji dengan Params **dummy** (contoh nilai ada di
`docs/EMAILJS_SETUP.md` §7 — jangan pakai data peserta asli).

### 7. Opsional (disarankan)
- Template generik (penolakan/admin): `email-templates/emailjs-generic-notification-template.html` → set `EMAILJS_TEMPLATE_ID_GENERIC` — panduan `docs/EMAILJS_SETUP.md` §3.
- WhatsApp: `docs/EMAILJS_SETUP.md` §4.
- Cron kirim otomatis: `docs/SUPABASE_SETUP.md` §7.

### 8. Uji alur lengkap
Buka `index.html` → daftar dengan data dummy → unggah bukti → login
`admin/login.html` → **Verifikasi Pembayaran** → Konfirmasi → email masuk →
klik DOWNLOAD → pindai QR → respons `{"valid":true,...}`.

### 9. Hosting
GitHub + Vercel: `docs/DEPLOYMENT.md`.
(File kredensial lokal otomatis TIDAK ikut ter-commit.)

---

## Kalau email belum terkirim

Buka halaman **E-Ticket** di dashboard admin — status kirim + **pesan error
persisnya** tercatat di tabel riwayat (sistem tidak pernah memalsukan sukses):

| Pesan | Arti | Solusi |
|---|---|---|
| `EmailJS 403` | Akses server-side nonaktif | Langkah ⚠️-1 di atas |
| `EmailJS 401` | Private Key salah | Periksa ⚠️-2 |
| `...belum dikonfigurasi` | Secrets belum terpasang | Jalankan langkah 4 |
| Template terkirim tapi kosong | Content template belum ditempel | Langkah 6 |
