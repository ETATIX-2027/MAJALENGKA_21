#!/usr/bin/env bash
# ============================================================================
# setup-emailjs.sh — Pasang secrets EmailJS ke proyek Supabase Anda.
# Nilai akun Anda SUDAH terisi otomatis (service/template/public key).
# Anda hanya perlu mengisi SATU baris: EMAILJS_PRIVATE_KEY.
#
# Jalankan dari folder root proyek:  bash setup-emailjs.sh
# ============================================================================
set -euo pipefail

PROJECT_REF="vxpeicwcyyfrrsfkdclp"

# --- Nilai akun Anda (sudah terisi) ---------------------------------------
EMAILJS_PUBLIC_KEY="HqSok5J6cbP8l9ToD"        # ✓ terverifikasi valid 29 Des 2026
EMAILJS_SERVICE_ID="service_lu5ysl7"
EMAILJS_TEMPLATE_ID="template_kuc6wdx"

# >>>>>>>>>>>>>>>>>>>>>>>>>> GANTI SATU BARIS INI <<<<<<<<<<<<<<<<<<<<<<<<<<<
# Salin "Private Key" dari https://dashboard.emailjs.com/admin/account
# (bagian API Keys — pasangan dari Public Key di atas):
EMAILJS_PRIVATE_KEY="${EMAILJS_PRIVATE_KEY:-GANTI_DENGAN_PRIVATE_KEY_ANDA}"
# ===========================================================================

# --- Opsional: template generik (penolakan pembayaran / notifikasi admin) -
# Bila Anda juga membuat template dari
# email-templates/emailjs-generic-notification-template.html, isi ID-nya:
EMAILJS_TEMPLATE_ID_GENERIC="${EMAILJS_TEMPLATE_ID_GENERIC:-}"

if [[ "$EMAILJS_PRIVATE_KEY" == GANTI_DENGAN_PRIVATE_KEY_ANDA* ]]; then
  echo "✗ EMAILJS_PRIVATE_KEY belum diisi."
  echo
  echo "  1) Buka https://dashboard.emailjs.com/admin/account"
  echo "  2) Salin nilai 'Private Key' (pasangan Public Key HqSok5J6cbP8l9ToD)"
  echo "  3) Edit file ini → ganti GANTI_DENGAN_PRIVATE_KEY_ANDA"
  echo "     (atau: export EMAILJS_PRIVATE_KEY=... lalu jalankan ulang)"
  echo
  echo "  Pastikan juga 'API access from server-side environments' AKTIF di"
  echo "  https://dashboard.emailjs.com/admin/account/security"
  exit 1
fi

echo "→ Menautkan proyek Supabase ($PROJECT_REF)…"
supabase link --project-ref "$PROJECT_REF"

echo "→ Memasang secrets EmailJS…"
if [[ -n "$EMAILJS_TEMPLATE_ID_GENERIC" ]]; then
  supabase secrets set \
    EMAILJS_PUBLIC_KEY="$EMAILJS_PUBLIC_KEY" \
    EMAILJS_PRIVATE_KEY="$EMAILJS_PRIVATE_KEY" \
    EMAILJS_SERVICE_ID="$EMAILJS_SERVICE_ID" \
    EMAILJS_TEMPLATE_ID="$EMAILJS_TEMPLATE_ID" \
    EMAILJS_TEMPLATE_ID_GENERIC="$EMAILJS_TEMPLATE_ID_GENERIC"
else
  supabase secrets set \
    EMAILJS_PUBLIC_KEY="$EMAILJS_PUBLIC_KEY" \
    EMAILJS_PRIVATE_KEY="$EMAILJS_PRIVATE_KEY" \
    EMAILJS_SERVICE_ID="$EMAILJS_SERVICE_ID" \
    EMAILJS_TEMPLATE_ID="$EMAILJS_TEMPLATE_ID"
fi

echo
echo "✓ Secrets EmailJS terpasang. (Tidak perlu deploy ulang — dibaca runtime.)"
echo "  Langkah berikutnya:  bash verify-emailjs.sh"
