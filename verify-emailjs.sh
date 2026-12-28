#!/usr/bin/env bash
# ============================================================================
# verify-emailjs.sh — Periksa kesiapan akun EmailJS TANPA mengirim email.
#
# Cara kerja: request dikirim dengan ID template PALSU
# (template_zzprobe…) — autentikasi & pengaturan akun diperiksa, tetapi
# email TIDAK PERNAH terkirim karena template tidak ada.
#
# Jalankan dari folder root proyek:  bash verify-emailjs.sh
# Bila Private Key sudah Anda set di setup-emailjs.sh / env, skrip ikut
# memeriksanya:
#   EMAILJS_PRIVATE_KEY=… bash verify-emailjs.sh
# ============================================================================
set -euo pipefail

EMAILJS_PUBLIC_KEY="HqSok5J6cbP8l9ToD"
EMAILJS_SERVICE_ID="service_lu5ysl7"
EMAILJS_PRIVATE_KEY="${EMAILJS_PRIVATE_KEY:-}"
FAKE_TEMPLATE="template_zzprobe00000000"   # sengaja tidak ada → tidak pernah kirim
URL="https://api.emailjs.com/api/v1.0/email/send"

probe() { # $1 = extra JSON fragment (accessToken)
  local extra="$1"
  local body="{\"user_id\":\"$EMAILJS_PUBLIC_KEY\",\"service_id\":\"$EMAILJS_SERVICE_ID\",\"template_id\":\"$FAKE_TEMPLATE\"$extra,\"template_params\":{\"to_name\":\"Probe\"}}"
  curl -sS -o /tmp/verify-emailjs.out -w "%{http_code}" -X POST "$URL" \
    -H "Content-Type: application/json" -d "$body" 2>/dev/null || echo "000"
}

echo "== Probe 1: Public Key + pengaturan akun (tanpa Private Key) =="
CODE=$(probe "")
BODY="$(cat /tmp/verify-emailjs.out 2>/dev/null || echo '')"
echo "HTTP $CODE — $BODY"

VERDICT=""
case "$CODE" in
  403) VERDICT="✗ Akses API server-side masih NONAKTIF.
     → Aktifkan 'API access from server-side environments' di
       https://dashboard.emailjs.com/admin/account/security" ;;
  400) VERDICT="✗ Public Key tidak diterima.
     → Periksa kembali API Keys di dashboard" ;;
  401) VERDICT="✗ Autentikasi ditolak (401).";;
  404) VERDICT="✓ Akses AKTIF & Public Key valid (template palsu memang tidak ditemukan — sesuai rencana)." ;;
  200|*) VERDICT="? Respons tak terduga — periksa body di atas." ;;
esac
echo "$VERDICT"

if [[ -n "$EMAILJS_PRIVATE_KEY" ]]; then
  echo
  echo "== Probe 2: Public Key + Private Key (AccessToken) =="
  CODE2=$(probe ",\"accessToken\":\"$EMAILJS_PRIVATE_KEY\"")
  BODY2="$(cat /tmp/verify-emailjs.out 2>/dev/null || echo '')"
  echo "HTTP $CODE2 — $BODY2"
  case "$CODE2" in
    403) echo "✗ Akses server-side masih nonaktif (lihat Probe 1)." ;;
    401) echo "✗ Private Key TIDAK valid → salin ulang dari dashboard." ;;
    404) echo "✓ Kredensial valid & akses server-side AKTIF — SISTEM SIAP KIRIM." ;;
    400) echo "✗ Request ditolak — periksa body di atas." ;;
    *)   echo "? Respons tak terduga — periksa body di atas." ;;
  esac
else
  echo
  echo "(Private Key belum diset — setelah mengisinya lewat setup-emailjs.sh,"
  echo " jalankan ulang skrip ini untuk verifikasi lengkap Probe 2.)"
fi
