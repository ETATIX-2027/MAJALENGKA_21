import { json, preflight } from "../_shared/cors.ts";
import { requireAdmin, logActivity } from "../_shared/admin-auth.ts";
import { processQueuedDeliveries } from "../_shared/deliver.ts";

/**
 * Kirim ulang e-ticket (email + WhatsApp) untuk tiket yang SUDAH ada.
 * Tidak pernah membuat tiket baru — hanya mengantrekan pengiriman baru.
 *
 * Retry dicatat pada baris ticket_deliveries yang sama (kolom attempts
 * menaik) — riwayat pengiriman tetap utuh, tanpa baris duplikat menumpuk.
 */
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return preflight();
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const ctx = await requireAdmin(req);
  if (!ctx) return json({ error: "Akses ditolak — admin tidak terverifikasi." }, 401);

  try {
    const body = await req.json().catch(() => null);
    const ticketId = String(body?.ticket_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(ticketId)) {
      return json({ error: "ID tiket tidak valid." }, 400);
    }

    const { admin } = ctx;

    const { data: ticket, error: tErr } = await admin
      .from("tickets")
      .select(
        "id, ticket_number, pdf_path, qr_path, status, " +
        "registrations(registration_id:id, registration_number, email, whatsapp, status)",
      )
      .eq("id", ticketId)
      .maybeSingle();

    if (tErr || !ticket) return json({ error: "Tiket tidak ditemukan." }, 404);
    if (ticket.status === "revoked") {
      return json({ error: "Tiket ini telah dicabut — tidak dapat dikirim." }, 409);
    }
    if (!ticket.pdf_path) {
      return json({ error: "PDF tiket belum tersedia — buat ulang melalui konfirmasi." }, 409);
    }

    const reg = ticket.registrations ?? { registration_number: null, email: null, whatsapp: null };

    // 1. Baris failed lama → kembali ke queued (retry pada baris yang sama;
    //    attempts terus bertambah → audit retry utuh).
    await admin.from("ticket_deliveries")
      .update({ status: "queued", error_message: null })
      .eq("ticket_id", ticket.id)
      .in("status", ["failed", "sending"]);

    // 2. Pastikan kedua kanal punya baris antrean (insert bila belum ada).
    const { data: existing } = await admin
      .from("ticket_deliveries")
      .select("channel")
      .eq("ticket_id", ticket.id);
    const channels = new Set((existing ?? []).map((d) => d.channel));
    const toInsert: Array<{ ticket_id: string; channel: string; recipient: string; status: string }> = [];
    if (!channels.has("email") && reg.email) {
      toInsert.push({ ticket_id: ticket.id, channel: "email", recipient: reg.email, status: "queued" });
    }
    if (!channels.has("whatsapp") && reg.whatsapp) {
      toInsert.push({ ticket_id: ticket.id, channel: "whatsapp", recipient: reg.whatsapp, status: "queued" });
    }
    if (toInsert.length) {
      await admin.from("ticket_deliveries").insert(toInsert);
    }

    // 3. Proses antrean (best-effort; kegagalan tercatat untuk retry lanjutan).
    let dispatch: { processed: number; sent: number; failed: number; remaining: number } | null = null;
    try {
      dispatch = await processQueuedDeliveries(admin, 10);
    } catch (_e) {
      dispatch = null;
    }

    await logActivity(ctx.admin, ctx.adminEmail, "resend_ticket", reg.registration_number ?? null, {
      ticket_number: ticket.ticket_number,
      dispatch,
    });

    return json({ ok: true, ticket_number: ticket.ticket_number, dispatch });
  } catch (err) {
    return json({ error: `Kesalahan server: ${String(err).slice(0, 200)}` }, 500);
  }
});
