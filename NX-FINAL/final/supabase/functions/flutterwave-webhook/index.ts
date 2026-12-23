// Flutterwave calls this when a payment finishes. It checks the payment with Flutterwave and marks the order paid.
// Secrets needed (Edge Functions > Secrets): FLW_SECRET_KEY (your Flutterwave secret key) and FLW_SECRET_HASH (any long random text you also type into Flutterwave's webhook settings).
// Optional alert secrets: RESEND_API_KEY + NOTIFY_EMAIL (email), CALLMEBOT_PHONE + CALLMEBOT_KEY (WhatsApp).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are added automatically.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/* ---- tell the shop owner about an order (email via Resend, and/or WhatsApp via CallMeBot). Never blocks or breaks an order. ---- */
const h = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
async function notifyOwner(o: any, headline: string) {
  const money = (n: number, c: string) => new Intl.NumberFormat("en", { style: "currency", currency: c }).format(n);
  const paidIn = money(Number(o.expected_minor) / 100, o.currency);
  const items = (o.items ?? []).map((i: any) => `${i.qty} x ${i.name} (${i.options})`);
  const gift = o.recipient ? `Gift for: ${o.recipient.name} ${o.recipient.phone}${o.recipient.note ? " - " + o.recipient.note : ""}` : "";
  const lines = [headline, `Order ${o.ref}`, `Total: ${paidIn} (NGN ${Number(o.total_ngn).toLocaleString("en")})`, ...items, "",
    `Customer: ${o.name}, ${o.phone}, ${o.email}`, `Deliver to: ${o.address}, ${o.city}, ${o.country}`, gift].filter((x) => x !== "");
  const jobs: Promise<unknown>[] = [];
  const key = Deno.env.get("RESEND_API_KEY"), to = Deno.env.get("NOTIFY_EMAIL");
  if (key && to) jobs.push(fetch("https://api.resend.com/emails", { method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ from: Deno.env.get("FROM_EMAIL") ?? "NX Orders <onboarding@resend.dev>", to: to.split(",").map((s) => s.trim()), subject: `${headline}: ${o.ref} (${paidIn})`,
      html: lines.map((l) => `<p style="margin:4px 0;font-family:sans-serif">${h(l)}</p>`).join("") }) }));
  const ph = Deno.env.get("CALLMEBOT_PHONE"), ck = Deno.env.get("CALLMEBOT_KEY");
  if (ph && ck) jobs.push(fetch(`https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(ph)}&apikey=${encodeURIComponent(ck)}&text=${encodeURIComponent(lines.join("\n"))}`));
  await Promise.allSettled(jobs);
}

Deno.serve(async (req) => {
  const hash = Deno.env.get("FLW_SECRET_HASH") ?? "";
  if (!hash || !same(req.headers.get("verif-hash") ?? "", hash)) return new Response("unauthorized", { status: 401 });

  const ev = await req.json().catch(() => ({}));
  const id = ev?.data?.id;
  if (ev?.event === "charge.completed" && id) {
    // Never trust the webhook body alone: ask Flutterwave for the real status.
    const r = await fetch(`https://api.flutterwave.com/v3/transactions/${id}/verify`, {
      headers: { Authorization: `Bearer ${Deno.env.get("FLW_SECRET_KEY")}` },
    });
    const v = (await r.json().catch(() => ({})))?.data;
    if (v && v.status === "successful") {
      const db = createClient(Deno.env.get("SUPABASE_URL")!, (Deno.env.get("NX_SERVICE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"))!);
      const { data: o } = await db.from("orders").select("*").eq("ref", v.tx_ref).maybeSingle();
      if (o) {
        const paid = Math.round(Number(v.amount) * 100);
        const enough = v.currency === o.currency && paid >= Number(o.expected_minor);
        const patch: Record<string, unknown> = { paid_minor: paid, paid_at: new Date().toISOString() };
        if (o.status === "pending") {
          patch.status = enough ? "paid" : "pending";
          if (!enough) patch.note = "Payment received but the amount or currency does not match the order. Check it in Flutterwave.";
        } else if (o.status === "cancelled") {
          patch.note = "Payment arrived after this order was cancelled. Refund it in Flutterwave.";
        }
        await db.from("orders").update(patch).eq("id", o.id);
        if (o.status === "pending" && enough) await notifyOwner(o, "NEW PAID ORDER");
      }
    }
  }
  return new Response("ok");
});
