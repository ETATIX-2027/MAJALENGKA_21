-- ============================================================================
-- MAJALENGKA HALF MARATHON 21.1 — SUPABASE MIGRATION 0002 (EmailJS)
-- Jalankan file ini SETELAH 0001_init.sql di Supabase Dashboard → SQL Editor.
-- Isi: status pengiriman 'sending', status tiket (generated/ready/revoked),
--       kolom path QR PNG, dan bucket publik untuk aset email (logo).
-- Idempotent: aman dijalankan berulang.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. ticket_deliveries.status → tambah 'sending'
--    Siklus: queued → sending → sent | failed (kembali ke queued saat retry).
-- ----------------------------------------------------------------------------
do $$
declare
  constraint_name text;
begin
  select conname into constraint_name
  from pg_constraint
  where conrelid = 'public.ticket_deliveries'::regclass
    and pg_get_constraintdef(oid) ilike '%status in (%queued%sent%failed%%';
  if constraint_name is not null then
    execute format('alter table public.ticket_deliveries drop constraint %I', constraint_name);
  end if;
end $$;

alter table public.ticket_deliveries
  add constraint ticket_deliveries_status_check
  check (status in ('queued','sending','sent','failed'));

-- ----------------------------------------------------------------------------
-- 2. tickets.status → generated / ready / revoked
--    generated : tiket sudah diterbitkan (record + nomor + qr_token)
--    ready     : PDF e-ticket & QR PNG sudah tersedia di storage → siap dikirim
--    revoked   : tiket dicabut panitia (tidak lulus verifikasi check-in)
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tickets' and column_name = 'status'
  ) then
    alter table public.tickets
      add column status text not null default 'generated';
  end if;
end $$;

do $$
declare
  constraint_name text;
begin
  select conname into constraint_name
  from pg_constraint
  where conrelid = 'public.tickets'::regclass
    and conname like 'tickets_status_check';
  if constraint_name is not null then
    execute format('alter table public.tickets drop constraint %I', constraint_name);
  end if;
end $$;

alter table public.tickets
  add constraint tickets_status_check
  check (status in ('generated','ready','revoked'));

-- ----------------------------------------------------------------------------
-- 3. tickets.qr_path → lokasi PNG QR Code di bucket e-tickets (untuk email)
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tickets' and column_name = 'qr_path'
  ) then
    alter table public.tickets add column qr_path text;
  end if;
end $$;

-- Tiket lama yang sudah punya PDF ditandai 'ready' (agar bisa dikirim ulang).
update public.tickets
set status = 'ready'
where pdf_path is not null and status = 'generated';

-- ----------------------------------------------------------------------------
-- 4. Bucket publik untuk aset email (logo header) — HANYA logo, bukan data
--    peserta. Logo yang sama juga tercetak pada PDF e-ticket.
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('public-assets', 'public-assets', true)
on conflict (id) do nothing;

-- Tidak ada kebijakan tulis untuk anon/admin pada bucket ini → hanya Edge
-- Function (service role) yang dapat mengunggah logo. Publik hanya membaca.

-- ----------------------------------------------------------------------------
-- 5. Indeks antrean pengiriman
-- ----------------------------------------------------------------------------
create index if not exists ticket_deliveries_queue_idx
  on public.ticket_deliveries (status, created_at asc);
