import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  sendTicketEmail,
  sendWhatsApp,
  ticketWaMessage,
} from "./notify.ts";
import { EVENT, verifyUrlFor, ticketLinkTtlHours, logoPublicUrl } from "./event.ts";
import { buildQrPng } from "./ticket-pdf.ts";

export interface DispatchSummary {
  processed: number;
  sent: number;
  failed: number;
  remaining: number;
}

/**
 * Mesin antrean pengiriman e-ticket (EmailJS + WhatsApp).
 *
 * Garansi:
 *  1. Idempotensi kirim: baris di-"claim" secara atomik (queued → sending) —
 *     dispatch ganda / dispatcher yang berjalan bersamaan TIDAK mengirim
 *     email dua kali.
 *  2. Status `sent` hanya bila provider membalas sukses (HTTP 200 EmailJS).
 *  3. Kegagalan tercatat lengkap di `ticket_deliveries` untuk retry admin.
 *  4. Retry tidak pernah membuat tiket baru (tiket dibuat sekali di
 *     admin-confirm-payment — UNIQUE tickets.registration_id).
 */

interface DeliveryRow {
  id: string;
  channel: "email" | "whatsapp";
  recipient: string;
  attempts: number;
  tickets: {
    id: string;
    ticket_number: string;
    qr_token: string;
    pdf_path: string | null;
    qr_path: string | null;
    registrations: {
      full_name: string;
      registration_number: string;
      email: string;
      whatsapp: string;
      bib_name: string;
      jersey_size: string;
      categories: { name: string } | null;
    } | null;
  } | null;
}

/** Pastikan PNG QR untuk email tersedia di bucket e-tickets (idempoten). */
async function ensureQrImage(admin: SupabaseClient, ticket: {
  id: string;
  qr_token: string;
  qr_path: string | null;
  pdf_path: string | null;
}): Promise<string | null> {
  if (ticket.qr_path) return ticket.qr_path;
  try {
    const qrPath = `${ticket.id}-qr.png`;
    const png = await buildQrPng(verifyUrlFor(ticket.qr_token));
    const { error } = await admin.storage
      .from("e-tickets")
      .upload(qrPath, png, { contentType: "image/png", upsert: true });
    if (error) throw new Error(error.message);
    await admin.from("tickets").update({ qr_path: qrPath }).eq("id", ticket.id);
    return qrPath;
  } catch (_e) {
    return null;
  }
}

export async function processQueuedDeliveries(
  admin: SupabaseClient,
  limit = 20,
): Promise<DispatchSummary> {
  // 1. Ambil kandidat antrean.
  const { data: candidates, error } = await admin
    .from("ticket_deliveries")
    .select(
      "id, channel, recipient, attempts, tickets(id, ticket_number, qr_token, " +
      "pdf_path, qr_path, registrations(full_name, registration_number, email, " +
      "whatsapp, bib_name, jersey_size, categories(name)))",
    )
    .eq("status", "queued")
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error || !candidates || candidates.length === 0) {
    const { count: remainingNone } = await admin
      .from("ticket_deliveries")
      .select("id", { count: "exact", head: true })
      .eq("status", "queued");
    return { processed: 0, sent: 0, failed: 0, remaining: remainingNone ?? 0 };
  }

  // 2. CLAIM ATOMIK: hanya baris yang benar-benar berpindah queued → sending
  //    yang diproses dispatcher ini. Dispatcher lain yang berjalan bersamaan
  //    mendapatkan 0 baris → tidak ada pengiriman ganda.
  const ids = candidates.map((c) => c.id);
  const { data: claimed, error: claimErr } = await admin
    .from("ticket_deliveries")
    .update({ status: "sending" })
    .in("id", ids)
    .eq("status", "queued")
    .select("id, channel, recipient, attempts");

  if (claimErr || !claimed) {
    return { processed: 0, sent: 0, failed: 0, remaining: ids.length };
  }

  const claimedIds = new Set(claimed.map((c) => c.id));
  const queue = (candidates as DeliveryRow[]).filter((c) => claimedIds.has(c.id));

  let sent = 0, failed = 0;
  const ttlSeconds = ticketLinkTtlHours() * 3600;

  for (const item of queue) {
    const ticket = item.tickets;
    const reg = ticket?.registrations;
    const failure = async (message: string): Promise<void> => {
      failed++;
      await admin.from("ticket_deliveries").update({
        status: "failed",
        error_message: message.slice(0, 500),
        attempts: (item.attempts ?? 0) + 1,
      }).eq("id", item.id);
    };

    if (!ticket || !reg || !ticket.pdf_path) {
      await failure("Data tiket/PDF tidak lengkap");
      continue;
    }

    // Tautan bertanda tangan (PDF + QR gambar) — dibuat segar setiap dispatch.
    let downloadUrl = "";
    try {
      const { data: signed } = await admin.storage
        .from("e-tickets")
        .createSignedUrl(ticket.pdf_path, ttlSeconds);
      downloadUrl = signed?.signedUrl ?? "";
    } catch (_e) {
      await failure("Gagal membuat signed URL PDF");
      continue;
    }
    if (!downloadUrl) {
      await failure("Gagal membuat signed URL PDF");
      continue;
    }

    let qrCodeUrl = "";
    const qrPath = await ensureQrImage(admin, {
      id: ticket.id,
      qr_token: ticket.qr_token,
      qr_path: ticket.qr_path,
      pdf_path: ticket.pdf_path,
    });
    if (qrPath) {
      const { data: qrSigned } = await admin.storage
        .from("e-tickets")
        .createSignedUrl(qrPath, ttlSeconds);
      qrCodeUrl = qrSigned?.signedUrl ?? "";
    }

    let result: { ok: boolean; providerMessageId?: string; error?: string };
    if (item.channel === "email") {
      // Penerima selalu dibaca dari database (registrasi), bukan dari request.
      if (!qrCodeUrl) {
        await failure("Gambar QR e-ticket belum tersedia");
        continue;
      }
      result = await sendTicketEmail({
        fullName: reg.full_name,
        email: reg.email,
        registrationNumber: reg.registration_number,
        ticketNumber: ticket.ticket_number,
        categoryName: reg.categories?.name ?? "-",
        bibName: reg.bib_name,
        jerseySize: reg.jersey_size,
        eventName: EVENT.name,
        eventDate: EVENT.date,
        eventLocation: EVENT.location,
        organizerName: EVENT.organizerName,
        supportEmail: EVENT.supportEmail,
        supportPhone: EVENT.supportPhone,
        supportWhatsapp: EVENT.supportWhatsApp,
        qrCodeUrl,
        downloadUrl,
        logoUrl: logoPublicUrl(),
        website: EVENT.website,
        instagramUrl: EVENT.instagram,
        tiktokUrl: EVENT.tiktok,
      });
    } else {
      result = await sendWhatsApp(
        reg.whatsapp,
        ticketWaMessage({
          fullName: reg.full_name,
          ticketNumber: ticket.ticket_number,
          registrationNumber: reg.registration_number,
          downloadUrl,
        }),
      );
    }

    if (result.ok) {
      sent++;
      await admin.from("ticket_deliveries").update({
        status: "sent",
        sent_at: new Date().toISOString(),
        provider_message_id: result.providerMessageId ?? null,
        error_message: null,
        attempts: (item.attempts ?? 0) + 1,
      }).eq("id", item.id);
    } else {
      await failure(result.error ?? "unknown");
    }
  }

  const { count: remaining } = await admin
    .from("ticket_deliveries")
    .select("id", { count: "exact", head: true })
    .eq("status", "queued");

  return { processed: queue.length, sent, failed, remaining: remaining ?? 0 };
}
