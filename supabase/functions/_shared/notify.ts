/**
 * Pengiriman email via EMAILJS (REST API server-side) dan WhatsApp
 * (provider generik) — dipanggil dari Edge Functions Supabase.
 *
 * Semua kredensial dibaca dari environment secrets Supabase:
 *   EMAILJS_PUBLIC_KEY    — "Public Key" akun EmailJS
 *   EMAILJS_PRIVATE_KEY   — "Private Key" akun EmailJS (JANGAN pernah ke frontend)
 *   EMAILJS_SERVICE_ID     — ID Email Service yang terhubung (mis. Gmail SMTP)
 *   EMAILJS_TEMPLATE_ID    — ID template "E-Ticket" (email-templates/emailjs-e-ticket-template.html)
 *   EMAILJS_TEMPLATE_ID_GENERIC — (opsional) ID template notifikasi umum
 *                                  (email-templates/emailjs-generic-notification-template.html)
 *   WHATSAPP_API_URL / WHATSAPP_API_TOKEN — (opsional) provider WhatsApp
 *
 * Prinsip: status "terkirim" HANYA ditetapkan bila EmailJS membalas HTTP 200.
 * Bila kredensial belum diisi atau provider menolak, hasil GAGAL dengan pesan
 * jelas — tidak pernah dipalsukan sebagai sukses.
 *
 * Endpoint resmi: POST https://api.emailjs.com/api/v1.0/email/send
 * (dokumentasi: https://www.emailjs.com/docs/rest-api/send-emails/)
 */

export interface SendResult {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
}

const EMAILJS_ENDPOINT = "https://api.emailjs.com/api/v1.0/email/send";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_PARAM_LENGTH = 4000;

/** Escape nilai sebelum dimasukkan ke template EmailJS (template menyisipkan mentah). */
export function escapeEmailValue(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function emailjsCoreConfig(): { userId: string; privateKey: string; serviceId: string } | null {
  const userId = Deno.env.get("EMAILJS_PUBLIC_KEY")?.trim() || "";
  const privateKey = Deno.env.get("EMAILJS_PRIVATE_KEY")?.trim() || "";
  const serviceId = Deno.env.get("EMAILJS_SERVICE_ID")?.trim() || "";
  if (!userId || !privateKey || !serviceId) return null;
  return { userId, privateKey, serviceId };
}

export function emailConfigured(): boolean {
  const core = emailjsCoreConfig();
  return core !== null && Boolean(Deno.env.get("EMAILJS_TEMPLATE_ID")?.trim());
}

export function genericEmailConfigured(): boolean {
  const core = emailjsCoreConfig();
  return core !== null && Boolean(Deno.env.get("EMAILJS_TEMPLATE_ID_GENERIC")?.trim());
}

export function whatsappConfigured(): boolean {
  return Boolean(Deno.env.get("WHATSAPP_API_URL") && Deno.env.get("WHATSAPP_API_TOKEN"));
}

/** Validasi payload sebelum dikirim: semua nilai string, tidak kosong, tidak kepanjangan. */
function validateParams(params: Record<string, string>): string | null {
  for (const [key, value] of Object.entries(params)) {
    if (typeof value !== "string") return `Parameter ${key} bukan string.`;
    if (value.length === 0) return `Parameter ${key} kosong.`;
    if (value.length > MAX_PARAM_LENGTH) {
      return `Parameter ${key} melebihi ${MAX_PARAM_LENGTH} karakter.`;
    }
  }
  return null;
}

/**
 * Kirim email melalui EmailJS REST API.
 * - templateId: ID template di dashboard EmailJS.
 * - params: variabel template — nilai sudah di-escape oleh pemanggil bila perlu.
 */
export async function sendEmailViaEmailJS(
  templateId: string,
  params: Record<string, string>,
): Promise<SendResult> {
  const core = emailjsCoreConfig();
  if (!core) {
    return {
      ok: false,
      error: "EMAILJS_PUBLIC_KEY / EMAILJS_PRIVATE_KEY / EMAILJS_SERVICE_ID belum dikonfigurasi",
    };
  }
  const tid = templateId?.trim();
  if (!tid) return { ok: false, error: "TEMPLATE_ID EmailJS belum ditentukan" };

  const invalid = validateParams(params);
  if (invalid) return { ok: false, error: `Payload ditolak: ${invalid}` };

  const body = JSON.stringify({
    user_id: core.userId,
    service_id: core.serviceId,
    template_id: tid,
    accessToken: core.privateKey, // private key HANYA dipakai server-side
    template_params: params,
  });

  try {
    const res = await fetch(EMAILJS_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      // EmailJS membalas kode + penjelasan (401 unauthorized, 400 bad request, 429 rate limit…)
      return { ok: false, error: `EmailJS ${res.status}: ${text.slice(0, 300) || "(tanpa bodi)"}` };
    }
    // 200 { "status": 200, "text": "OK" } — hanya inilah yang dianggap terkirim.
    return { ok: true, providerMessageId: `emailjs:${tid}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `EmailJS exception: ${msg.slice(0, 300)}` };
  }
}

/* ===================== VARIABEL TEMPLATE E-TICKET ===================== */
/**
 * Standar variabel template EmailJS e-ticket (lihat
 * email-templates/emailjs-e-ticket-template.html):
 *
 *  {{to_name}} {{to_email}} {{event_name}} {{registration_number}}
 *  {{ticket_number}} {{category_name}} {{payment_status}} {{event_date}}
 *  {{event_location}} {{qr_code_url}} {{download_url}} {{organizer_name}}
 *  {{support_email}}  ← 13 variabel inti
 *  Ditambah pelengkap terdokumentasi:
 *  {{bib_name}} {{jersey_size}} {{support_phone}} {{support_whatsapp}}
 *  {{logo_url}} {{website}} {{instagram_url}} {{tiktok_url}}
 */
export interface TicketEmailVariables {
  fullName: string;
  email: string;
  registrationNumber: string;
  ticketNumber: string;
  categoryName: string;
  bibName: string;
  jerseySize: string;
  eventName: string;
  eventDate: string;
  eventLocation: string;
  organizerName: string;
  supportEmail: string;
  supportPhone: string;
  supportWhatsapp: string;
  qrCodeUrl: string;
  downloadUrl: string;
  logoUrl: string;
  website: string;
  instagramUrl: string;
  tiktokUrl: string;
}

/** Bangun & escape seluruh variabel EmailJS — dengan fallback aman, tanpa nilai kosong. */
export function buildTicketEmailParams(v: TicketEmailVariables): Record<string, string> {
  const fallback = (value: string, alt: string): string => {
    const s = String(value ?? "").trim();
    return s.length > 0 ? s : alt;
  };
  const raw: Record<string, string> = {
    to_name: fallback(v.fullName, "Peserta"),
    to_email: fallback(v.email, "-"),
    event_name: v.eventName,
    registration_number: v.registrationNumber,
    ticket_number: v.ticketNumber,
    category_name: fallback(v.categoryName, "-"),
    payment_status: "Confirmed — Pembayaran Terverifikasi",
    event_date: v.eventDate,
    event_location: v.eventLocation,
    qr_code_url: v.qrCodeUrl,
    download_url: v.downloadUrl,
    organizer_name: v.organizerName,
    support_email: v.supportEmail,
    bib_name: fallback(v.bibName, "-"),
    jersey_size: fallback(v.jerseySize, "-"),
    support_phone: v.supportPhone,
    support_whatsapp: v.supportWhatsapp,
    logo_url: v.logoUrl,
    website: v.website,
    instagram_url: v.instagramUrl,
    tiktok_url: v.tiktokUrl,
  };
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    params[key] = escapeEmailValue(value);
  }
  return params;
}

/** Kirim email E-TICKET (template utama). */
export async function sendTicketEmail(
  v: TicketEmailVariables,
): Promise<SendResult> {
  const templateId = Deno.env.get("EMAILJS_TEMPLATE_ID")?.trim() || "";
  if (!templateId) {
    return { ok: false, error: "EMAILJS_TEMPLATE_ID belum dikonfigurasi" };
  }
  return sendEmailViaEmailJS(templateId, buildTicketEmailParams(v));
}

/* ==================== TEMPLATE GENERIK (opsional) ==================== */

/**
 * Notifikasi umum (penolakan pembayaran, pemberitahuan admin) memakai template
 * generik dengan variabel {{subject}} dan {{message_html}}.
 * message_html dibangun server-side dari data tervalidasi — jangan mengandalkan
 * input browser mentah.
 */
export async function sendGenericEmail(
  to: string,
  subject: string,
  messageHtml: string,
  toName = "Peserta",
): Promise<SendResult> {
  const templateId = Deno.env.get("EMAILJS_TEMPLATE_ID_GENERIC")?.trim() || "";
  if (!templateId) {
    return { ok: false, error: "EMAILJS_TEMPLATE_ID_GENERIC belum dikonfigurasi" };
  }
  const core = emailjsCoreConfig();
  if (!core) {
    return {
      ok: false,
      error: "EMAILJS_PUBLIC_KEY / EMAILJS_PRIVATE_KEY / EMAILJS_SERVICE_ID belum dikonfigurasi",
    };
  }
  const params: Record<string, string> = {
    to_name: escapeEmailValue(toName),
    to_email: escapeEmailValue(to),
    subject: escapeEmailValue(subject),
    message_html: messageHtml,
  };
  return sendEmailViaEmailJS(templateId, params);
}

/* ============================ WHATSAPP ============================ */

/**
 * Mengirim pesan WhatsApp teks melalui provider yang kompatibel.
 * Format payload mengikuti WhatsApp Cloud API (Meta). Provider lain yang
 * menerima { target, message } dapat disesuaikan di satu tempat ini.
 */
export async function sendWhatsApp(to: string, message: string): Promise<SendResult> {
  const apiUrl = Deno.env.get("WHATSAPP_API_URL");
  const token = Deno.env.get("WHATSAPP_API_TOKEN");
  if (!apiUrl || !token) {
    return { ok: false, error: "WHATSAPP_API_URL / WHATSAPP_API_TOKEN belum dikonfigurasi" };
  }
  const payloadTarget = String(apiUrl).includes("graph.facebook.com")
    ? { messaging_product: "whatsapp", to, type: "text", text: { body: message } }
    : { target: to, message };
  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payloadTarget),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: `WhatsApp provider ${res.status}: ${JSON.stringify(body).slice(0, 300)}` };
    }
    return { ok: true, providerMessageId: body?.messages?.[0]?.id ?? body?.id ?? null };
  } catch (err) {
    return { ok: false, error: `WhatsApp exception: ${String(err).slice(0, 300)}` };
  }
}

export function ticketWaMessage(params: {
  fullName: string;
  ticketNumber: string;
  registrationNumber: string;
  downloadUrl: string;
}): string {
  return (
    `✅ *E-TICKET ${params.ticketNumber}*\n\n` +
    `Halo ${params.fullName}, pembayaran pendaftaran Anda telah diverifikasi.\n` +
    `No. Registrasi: ${params.registrationNumber}\n` +
    `No. Tiket: ${params.ticketNumber}\n\n` +
    `Unduh E-Ticket Anda (tautan berlaku terbatas):\n${params.downloadUrl}\n\n` +
    `Tunjukkan QR Code pada E-Ticket saat race pack collection. Terima kasih!`
  );
}

/** Template HTML pesan penolakan untuk email generik (data tervalidasi + di-escape). */
export function rejectionEmailHtml(fullName: string, registrationNumber: string, reason: string): string {
  const esc = escapeEmailValue;
  return (
    `<p>Halo <strong>${esc(fullName)}</strong>,</p>` +
    `<p>Mohon maaf, bukti pembayaran pendaftaran Anda dengan nomor ` +
    `<strong>${esc(registrationNumber)}</strong> <strong style="color:#ad3d39">tidak dapat diverifikasi</strong> oleh panitia.</p>` +
    `<p><strong>Alasan:</strong> ${esc(reason)}</p>` +
    `<p>Silakan hubungi panitia untuk informasi lebih lanjut, atau daftar ulang dengan bukti pembayaran yang benar.</p>`
  );
}

/** Template HTML ringkasan pendaftaran baru untuk notifikasi admin. */
export function adminNotifyEmailHtml(input: {
  fullName: string;
  registrationNumber: string;
  categoryName: string;
  priceIdr: number;
  whatsapp: string;
  email: string;
}): string {
  const esc = escapeEmailValue;
  const rupiah = `Rp ${Number(input.priceIdr).toLocaleString("id-ID")}`;
  return (
    `<p>Pendaftaran baru masuk:</p>` +
    `<p><b>${esc(input.fullName)}</b> — ${esc(input.categoryName)} (${esc(rupiah)})<br>` +
    `No. Registrasi: <b>${esc(input.registrationNumber)}</b><br>` +
    `WhatsApp: ${esc(input.whatsapp)}<br>Email: ${esc(input.email)}</p>` +
    `<p>Buka dashboard admin untuk memverifikasi pembayaran.</p>`
  );
}
