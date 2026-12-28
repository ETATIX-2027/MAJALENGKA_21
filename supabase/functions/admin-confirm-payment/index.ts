import { json, preflight } from "../_shared/cors.ts";
import { requireAdmin, logActivity } from "../_shared/admin-auth.ts";
import { buildTicketPdf, buildQrPng, logoPngBytes } from "../_shared/ticket-pdf.ts";
import { processQueuedDeliveries } from "../_shared/deliver.ts";
import { EVENT, verifyUrlFor, logoPublicUrl } from "../_shared/event.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return preflight();
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const ctx = await requireAdmin(req);
  if (!ctx) return json({ error: "Akses ditolak — admin tidak terverifikasi." }, 401);

  try {
    const body = await req.json().catch(() => null);
    const registrationId = String(body?.registration_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(registrationId)) {
      return json({ error: "ID pendaftaran tidak valid." }, 400);
    }

    const { admin } = ctx;

    // Ambil data registrasi + bukti pembayaran.
    const { data: reg, error: regErr } = await admin
      .from("registrations")
      .select(
        "id, registration_number, status, full_name, bib_name, jersey_size, email, whatsapp, " +
        "categories(name, price_idr), payment_proofs(file_path)",
      )
      .eq("id", registrationId)
      .maybeSingle();

    if (regErr || !reg) return json({ error: "Pendaftaran tidak ditemukan." }, 404);

    // Idempotensi: bila sudah confirmed, kembalikan tiket yang ada (tidak duplikat).
    if (reg.status === "confirmed") {
      const { data: existing } = await admin
        .from("tickets")
        .select("ticket_number, status, pdf_path")
        .eq("registration_id", registrationId)
        .maybeSingle();
      return json({
        ok: true,
        already_confirmed: true,
        ticket_number: existing?.ticket_number ?? null,
        ticket_status: existing?.status ?? null,
        message: "Pendaftaran ini sudah dikonfirmasi sebelumnya.",
      });
    }
    if (reg.status === "rejected") {
      return json({ error: "Pendaftaran ini sudah ditolak — tidak bisa dikonfirmasi." }, 409);
    }
    if (!reg.payment_proofs) {
      return json({ error: "Bukti pembayaran belum diunggah peserta." }, 400);
    }

    // Transisi atomik pending → confirmed (hanya satu admin yang berhasil bila
    // tombol diklik bersamaan).
    const { data: updated, error: updateErr } = await admin
      .from("registrations")
      .update({
        status: "confirmed",
        confirmed_at: new Date().toISOString(),
        reviewed_by: ctx.adminUserId,
      })
      .eq("id", registrationId)
      .eq("status", "pending")
      .select("id, registration_number")
      .maybeSingle();

    if (updateErr) return json({ error: "Gagal memperbarui status." }, 500);
    if (!updated) {
      return json({ error: "Status berubah sebelum konfirmasi selesai. Muat ulang data." }, 409);
    }

    // Buat tiket (unique registration_id melindungi dari duplikat).
    const { data: ticket, error: ticketErr } = await admin
      .from("tickets")
      .insert({ registration_id: registrationId, issued_by: ctx.adminUserId, status: "generated" })
      .select("id, ticket_number, qr_token")
      .single();

    if (ticketErr || !ticket) {
      // Rollback status bila tiket gagal dibuat agar bisa dicoba ulang.
      await admin
        .from("registrations")
        .update({ status: "pending", confirmed_at: null, reviewed_by: null })
        .eq("id", registrationId)
        .eq("status", "confirmed");
      return json({ error: `Gagal menerbitkan tiket: ${ticketErr?.message ?? "-"}` }, 500);
    }

    // Aset tiket: PDF + QR PNG (ber-QR verifikasi server) ke storage privat,
    // plus logo publik untuk header email.
    const pdfPath = `${ticket.ticket_number}.pdf`;
    const qrPath = `${ticket.id}-qr.png`;
    let pdfOk = false;
    let qrOk = false;
    try {
      const pdfBytes = await buildTicketPdf({
        fullName: reg.full_name,
        registrationNumber: reg.registration_number,
        ticketNumber: ticket.ticket_number,
        categoryName: reg.categories?.name ?? "-",
        jerseySize: reg.jersey_size,
        bibName: reg.bib_name,
        qrToken: ticket.qr_token,
        verifyUrl: verifyUrlFor(ticket.qr_token),
        eventName: EVENT.name,
        eventDate: EVENT.date,
        eventLocation: EVENT.location,
        organizerName: EVENT.organizerName,
        supportEmail: EVENT.supportEmail,
      });
      const { error: uploadErr } = await admin.storage
        .from("e-tickets")
        .upload(pdfPath, pdfBytes, { contentType: "application/pdf", upsert: true });
      if (uploadErr) throw new Error(uploadErr.message);
      pdfOk = true;

      const qrPng = await buildQrPng(verifyUrlFor(ticket.qr_token));
      const { error: qrErr } = await admin.storage
        .from("e-tickets")
        .upload(qrPath, qrPng, { contentType: "image/png", upsert: true });
      if (!qrErr) qrOk = true;

      await admin.from("tickets").update({
        pdf_path: pdfOk ? pdfPath : null,
        qr_path: qrOk ? qrPath : null,
        status: pdfOk ? "ready" : "generated",
      }).eq("id", ticket.id);

      // Logo untuk header email (bucket publik; idempoten, best-effort).
      try {
        await admin.storage
          .from("public-assets")
          .upload("logo-putih.png", logoPngBytes(), {
            contentType: "image/png", upsert: true,
          });
      } catch (_logoErr) {
        // Logo opsional — template email tetap berfungsi tanpa gambar.
      }
    } catch (_pdfErr) {
      pdfOk = false; // Tiket tetap terbit; PDF/QR bisa dibuat ulang lewat resend.
    }

    // Antrekan pengiriman email + WhatsApp.
    await admin.from("ticket_deliveries").insert([
      { ticket_id: ticket.id, channel: "email", recipient: reg.email, status: "queued" },
      { ticket_id: ticket.id, channel: "whatsapp", recipient: reg.whatsapp, status: "queued" },
    ]);

    // Proses antrean segera (best-effort). Kegagalan pengiriman TIDAK boleh
    // menggagalkan konfirmasi — status tercatat di ticket_deliveries dan bisa
    // di-retry dari dashboard.
    let dispatch: { processed: number; sent: number; failed: number; remaining: number } | null = null;
    try {
      dispatch = await processQueuedDeliveries(admin, 10);
    } catch (_dispatchErr) {
      dispatch = null; // Antrean tetap ada — admin/cron dapat memproses ulang.
    }

    await logActivity(ctx.admin, ctx.adminEmail, "confirm_payment", registrationId, {
      ticket_number: ticket.ticket_number,
      ticket_status: pdfOk ? "ready" : "generated",
      pdf_generated: pdfOk,
      qr_generated: qrOk,
      logo_url: logoPublicUrl(),
      dispatch,
    });

    return json({
      ok: true,
      ticket_number: ticket.ticket_number,
      ticket_status: pdfOk ? "ready" : "generated",
      pdf_generated: pdfOk,
      qr_generated: qrOk,
      dispatch,
    });
  } catch (err) {
    return json({ error: `Kesalahan server: ${String(err).slice(0, 200)}` }, 500);
  }
});
