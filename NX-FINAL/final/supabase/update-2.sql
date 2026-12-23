-- Run this ONCE in Supabase > SQL Editor if you already ran setup.sql earlier.
-- Adds: payment method, "ordering for someone else" details, and payment settings.
alter table public.orders add column if not exists payment_method text not null default 'flutterwave'
  check (payment_method in ('flutterwave','transfer','whatsapp'));
alter table public.orders add column if not exists recipient jsonb;
insert into public.settings(key, value) values
  ('payments', '{"flutterwave": {"on": false, "publicKey": ""}, "transfer": {"on": false, "bankName": "", "accountName": "", "accountNumber": ""}}')
on conflict (key) do nothing;
