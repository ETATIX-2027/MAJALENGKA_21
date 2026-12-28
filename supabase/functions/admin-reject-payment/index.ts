import { json, preflight } from "../_shared/cors.ts";
import { requireAdmin, logActivity } from "../_shared/admin-auth.ts";
import { sendGenericEmail, genericEmailConfigured, rejectionEmailHtml } from "../_shared/notify.ts";
import { EVENT } from "../_shared/event.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return preflight();
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const ctx = await requireAdmin(req);
  if (!ctx) return json({ error: "Akses ditolak — admin tidak terverifikasi." }, 401);

  try {
    const body = await req.json().catch(() => null);
    const registrationId = String(body?.registration_id || "");
    const reason = String(body?.reason || "").trim();

    if (!/^[0-9a-f-]{36}$/i.test(registrationId)) {
      return json({ error: "ID pendaftaran tidak valid." }, 400);
    }
    if (reason.length < 10 || reason.length > 500) {
      return json({ error: "Alasan penolakan wajib 10–500 karakter." }, 400);
    }

    const { admin } = ctx;

    const { data: reg, error: regErr } = await admin
      .from("registrations")
      .select("id, registration_number, status, full_name, email")
      .eq("id", registrationId)
      .maybeSingle();

    if (regErr || !reg) return json({ error: "Pendaftaran tidak ditemukan." }, 404);
    if (reg.status === "confirmed") {
      return json({ error: "Pendaftaran sudah dikonfirmasi — tidak bisa ditolak." }, 409);
    }
    if (reg.status === "rejected") {
      return json({ ok: true, already_rejected: true, message: "Sudah ditolak sebelumnya." });
    }

    const { data: updated, error: updateErr } = await admin
      .from("registrations")
      .update({
        status: "rejected",
        rejection_reason: reason,
        rejected_at: new Date().toISOString(),
        reviewed_by: ctx.adminUserId,
      })
      .eq("id", registrationId)
      .eq("status", "pending")
      .select("id, registration_number")
      .maybeSingle();

    if (updateErr) return json({ error: "Gagal memperbarui status." }, 500);
    if (!updated) {
      return json({ error: "Status berubah sebelum penolakan selesai. Muat ulang data." }, 409);
    }

    // Beri tahu peserta via email (best-effort; hasil tercatat di activity log).
    // Alamat penerima SELALU dibaca dari database — bukan dari request browser.
    let notified = false;
    let notifyError: string | null = null;
    if (genericEmailConfigured()) {
      const res = await sendGenericEmail(
        reg.email,
        `Pembayaran Ditolak — ${reg.registration_number} · ${EVENT.name}`,
        rejectionEmailHtml(reg.full_name, reg.registration_number, reason),
        reg.full_name,
      );
      notified = res.ok;
      if (!res.ok) notifyError = res.error ?? null;
    } else {
      notifyError = "EMAILJS_TEMPLATE_ID_GENERIC belum dikonfigurasi";
    }

    await logActivity(ctx.admin, ctx.adminEmail, "reject_payment", registrationId, {
      reason,
      participant_notified: notified,
      notify_error: notifyError,
    });

    return json({ ok: true, participant_notified: notified, notify_error: notifyError });
  } catch (err) {
    return json({ error: `Kesalahan server: ${String(err).slice(0, 200)}` }, 500);
  }
});
