export const EVENT = {
  name: "MAJALENGKA HALF MARATHON 21.1",
  date: "Minggu, 18 Juli 2027",
  location: "Majalengka Kota",
  siteName: "DitiketinAja",
  /** Identitas penyelenggara pada email & footer (sumber: halaman kontak resmi situs). */
  organizerName: "Panitia MAJALENGKA HALF MARATHON 21.1 — DitiketinAja",
  supportEmail: Deno.env.get("EVENT_SUPPORT_EMAIL")?.trim() || "admin@ditiketinaja.com",
  supportPhone: "+62 811-2344-742",
  supportWhatsApp: "https://wa.me/628112344742",
  website: "https://ditiketinaja.com",
  instagram: "https://www.instagram.com/ditiketinaja_/",
  tiktok: "https://www.tiktok.com/@ditiketinaja_",
};

export function verifyUrlFor(qrToken: string): string {
  const base = Deno.env.get("VERIFY_BASE_URL");
  if (base) return `${base.replace(/\/$/, "")}?t=${qrToken}`;
  const url = Deno.env.get("SUPABASE_URL")!;
  return `${url}/functions/v1/verify-ticket?t=${qrToken}`;
}

/** Masa berlaku (jam) tautan bertanda tangan di email — default 168 jam (7 hari). */
export function ticketLinkTtlHours(): number {
  const raw = Number(Deno.env.get("TICKET_LINK_TTL_HOURS"));
  if (Number.isFinite(raw) && raw >= 1 && raw <= 720) return Math.floor(raw);
  return 168;
}

/** URL publik logo acara (bucket public-assets — diunggah otomatis oleh backend). */
export function logoPublicUrl(): string {
  const url = Deno.env.get("SUPABASE_URL")!;
  return `${url}/storage/v1/object/public/public-assets/logo-putih.png`;
}
