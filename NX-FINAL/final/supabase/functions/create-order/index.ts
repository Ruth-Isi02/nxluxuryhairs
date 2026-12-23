// Creates an order. The website sends WHAT was chosen (product, options, quantity) and the customer's details.
// This function works out the real prices from the database, so nobody can change the price from their browser.
// It also limits how many orders one person can send and (optionally) checks a Cloudflare Turnstile captcha.
//
// Settings: Edge Functions > create-order > turn "Verify JWT" OFF.
// Secrets (Edge Functions > Secrets): RESEND_API_KEY + NOTIFY_EMAIL (email alerts), CALLMEBOT_PHONE + CALLMEBOT_KEY (WhatsApp alerts, optional), TURNSTILE_SECRET (optional but recommended), ALLOWED_ORIGINS (optional, e.g. https://nxluxuryhairs.com,https://www.nxluxuryhairs.com).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are added automatically.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/* Option prices are SAMPLE defaults (must match index.html); the admin "Option prices" card overrides them.
   Exchange rates are NOT typed in any more: they are fetched automatically (see getRates) and cached in the settings table. */
const FALLBACK_RATES = { usd_ngn: 1359, usd_ghs: 11.62 }; // only used if the rate service has never answered
const RATE_MAX_AGE_MS = 6 * 3600e3;
async function getRates(db: any, S: Record<string, any>) {
  const cur = S.rates ?? {};
  let usd_ngn = Number(cur.usd_ngn) || FALLBACK_RATES.usd_ngn, usd_ghs = Number(cur.usd_ghs) || FALLBACK_RATES.usd_ghs;
  let updated: string | null = cur.updated ?? null;
  const margin = Math.min(15, Math.max(0, cur.margin === undefined ? 2 : Number(cur.margin) || 0));
  const stale = !updated || Date.now() - Date.parse(updated) > RATE_MAX_AGE_MS;
  if (stale) {
    try {
      const r = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(5000) });
      const j = await r.json();
      const n = Number(j?.rates?.NGN), g = Number(j?.rates?.GHS);
      if (j?.result === "success" && n > 100 && n < 10000 && g > 1 && g < 100) {
        usd_ngn = n; usd_ghs = g; updated = new Date().toISOString();
        await db.from("settings").upsert({ key: "rates", value: { ...cur, usd_ngn, usd_ghs, updated, margin, source: "open.er-api.com" } });
      }
    } catch (e) { console.warn("create-order: rate refresh failed", String(e)); }
  }
  const f = 1 + margin / 100;
  return { usd_ngn, usd_ghs, margin, updated, RATES: { NGN: 1, USD: (1 / usd_ngn) * f, GHS: (usd_ghs / usd_ngn) * f } as Record<string, number> };
}
const OPT = {
  colours: [["Natural black", 0], ["Dark brown", 0], ["Chestnut", 5000], ["Ginger", 15000], ["Burgundy", 15000], ["Honey blonde", 20000], ["613 blonde", 25000]] as [string, number][],
  lengths: [[12, -30000], [14, -20000], [16, -10000], [18, 0], [20, 12000], [22, 25000], [24, 40000], [26, 58000], [28, 78000], [30, 100000]] as [number, number][],
  grams: [[100, -15000], [150, -8000], [200, 0], [250, 30000], [300, 60000]] as [number, number][],
  style: { wig: 60000, bundles: 0 } as Record<string, number>,
  piece: { none: 0, closure: 25000, frontal: 45000 } as Record<string, number>,
  sizes: {
    closure: [["4x4", 0], ["5x5", 8000], ["6x6", 15000]] as [string, number][],
    frontal: [["13x4", 0], ["13x6", 12000], ["360", 25000]] as [string, number][],
  },
};
const LIMIT_10MIN = 5, LIMIT_HOUR = 15, LIMIT_ALL_HOUR = 300;

const allowed = (Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
function cors(req: Request) {
  const o = req.headers.get("origin") ?? "";
  const ok = allowed.length === 0 ? "*" : allowed.includes(o) ? o : allowed[0];
  return { "Access-Control-Allow-Origin": ok, "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin" };
}
const out = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const bad = (req: Request, message: string, status = 400) => {
  console.warn("create-order rejected:", status, message);
  return out(req, { error: message }, status);
};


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

const has = (m: Record<string, unknown>, k: unknown) => Object.hasOwn(m, String(k));
const txt = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return bad(req, "Use POST", 405);
  if (Number(req.headers.get("content-length") ?? 0) > 20000) return bad(req, "Request too large", 413);
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return bad(req, "Bad request");

  const db = createClient(Deno.env.get("SUPABASE_URL")!, (Deno.env.get("NX_SERVICE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"))!);
  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim();

  // public: current exchange rates (refreshes the cache when it is older than 6 hours)
  if (b.rates === true) {
    const { data } = await db.from("settings").select("key,value").eq("key", "rates");
    const R = await getRates(db, { rates: data?.[0]?.value ?? {} });
    return out(req, { usd_ngn: R.usd_ngn, usd_ghs: R.usd_ghs, margin: R.margin, updated: R.updated });
  }

  // health check used by check.html: shows what the function can see. Never returns any secret value.
  if (b.check === true) {
    const [r1, r2] = await Promise.all([db.from("settings").select("key,value"), db.from("products").select("id").eq("active", true)]);
    const S: Record<string, any> = {};
    (r1.data ?? []).forEach((x: any) => (S[x.key] = x.value ?? {}));
    return out(req, {
      keySource: Deno.env.get("NX_SERVICE_KEY") ? "NX_SERVICE_KEY" : "SUPABASE_SERVICE_ROLE_KEY",
      settingsError: r1.error?.message ?? null, productsError: r2.error?.message ?? null,
      settingsRows: (r1.data ?? []).length, activeProducts: (r2.data ?? []).length,
      flutterwaveReady: !!(S.payments?.flutterwave?.on && S.payments?.flutterwave?.publicKey),
      transferReady: !!(S.payments?.transfer?.on && S.payments?.transfer?.accountNumber),
      whatsappReady: !!S.shop?.whatsapp,
      ratesUpdated: S.rates?.updated ?? null, ratesUsdNgn: S.rates?.usd_ngn ?? null,
      captchaRequired: !!Deno.env.get("TURNSTILE_SECRET"),
      emailAlerts: !!(Deno.env.get("RESEND_API_KEY") && Deno.env.get("NOTIFY_EMAIL")),
      whatsappAlerts: !!(Deno.env.get("CALLMEBOT_PHONE") && Deno.env.get("CALLMEBOT_KEY")),
    });
  }

  // 1) captcha (only when TURNSTILE_SECRET is set)
  const secret = Deno.env.get("TURNSTILE_SECRET");
  if (secret) {
    const token = txt(b.captcha, 4096);
    if (!token) return bad(req, "Please complete the captcha and try again.", 403);
    const f = new URLSearchParams({ secret, response: token, remoteip: ip });
    const v = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: f }).then((r) => r.json()).catch(() => ({}));
    if (!v.success) return bad(req, "The captcha check failed. Please try again.", 403);
  }

  // 2) rate limit
  const now = Date.now(), iso = (ms: number) => new Date(now - ms).toISOString();
  await db.from("order_attempts").delete().lt("at", iso(24 * 3600e3));
  const cnt = async (ms: number, byIp: boolean) => {
    let q = db.from("order_attempts").select("id", { count: "exact", head: true }).gte("at", iso(ms));
    if (byIp) q = q.eq("ip", ip);
    return (await q).count ?? 0;
  };
  if ((await cnt(600e3, true)) >= LIMIT_10MIN || (await cnt(3600e3, true)) >= LIMIT_HOUR || (await cnt(3600e3, false)) >= LIMIT_ALL_HOUR)
    return bad(req, "Too many orders from this connection. Please wait a few minutes or order on WhatsApp.", 429);
  await db.from("order_attempts").insert({ ip });

  // 3) check the customer's details
  const cur = ["NGN", "USD", "GHS"].includes(b.currency) ? String(b.currency) : "NGN";
  const method = String(b.method);
  if (!["flutterwave", "transfer", "whatsapp"].includes(method)) return bad(req, "Choose a payment method");
  const c = { name: txt(b.name, 100), email: txt(b.email, 150), phone: txt(b.phone, 30), address: txt(b.address, 250), city: txt(b.city, 80), country: txt(b.country, 80) };
  if (Object.values(c).some((v) => !v)) return bad(req, "Please fill in all your details");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email)) return bad(req, "That email address does not look right");
  let recipient: Record<string, string> | null = null;
  if (b.recipient) {
    recipient = { name: txt(b.recipient.name, 100), phone: txt(b.recipient.phone, 30), note: txt(b.recipient.note, 300) };
    if (!recipient.name || !recipient.phone) return bad(req, "Add the recipient's name and phone");
  }

  // 4) read prices and settings from the database
  const [{ data: sets, error: e1 }, { data: prods, error: e2 }] = await Promise.all([
    db.from("settings").select("key,value"),
    db.from("products").select("*").eq("active", true),
  ]);
  if (e1 || e2) {
    console.error("create-order: could not read settings/products", e1?.message ?? "", e2?.message ?? "");
    return bad(req, "The shop could not load its settings. Please try again in a minute or order on WhatsApp.", 500);
  }
  const S: Record<string, any> = {};
  (sets ?? []).forEach((s: any) => (S[s.key] = s.value ?? {}));
  const pay = S.payments ?? {};
  if (method === "flutterwave" && !(pay.flutterwave?.on && pay.flutterwave?.publicKey)) return bad(req, "Card payment is not available right now");
  if (method === "transfer" && !(pay.transfer?.on && pay.transfer?.accountNumber)) { console.error("create-order: transfer off or incomplete", JSON.stringify(pay.transfer ?? null)); return bad(req, "Bank transfer is not available right now"); }
  if (method === "whatsapp" && !S.shop?.whatsapp) return bad(req, "WhatsApp ordering is not available right now");
  const payCur = method === "flutterwave" ? cur : "NGN";

  // option prices = defaults + the admin's overrides (same rules as the website)
  const ov = S.options ?? {};
  const LEN = Object.fromEntries(OPT.lengths.map(([l, x]) => [l, ov.lengths?.[l] != null ? +ov.lengths[l] : x]));
  const GRM = Object.fromEntries(OPT.grams.map(([g, x]) => [g, ov.grams?.[g] != null ? +ov.grams[g] : x]));
  const STY: Record<string, number> = { ...OPT.style }, PCS: Record<string, number> = { ...OPT.piece };
  Object.keys(STY).forEach((k) => { if (ov.style?.[k] != null) STY[k] = +ov.style[k]; });
  Object.keys(PCS).forEach((k) => { if (ov.piece?.[k] != null) PCS[k] = +ov.piece[k]; });
  const SZC: Record<string, Record<string, number>> = { closure: {}, frontal: {} };
  (["closure", "frontal"] as const).forEach((t) => OPT.sizes[t].forEach(([s, x]) => (SZC[t][s] = ov.sizes?.[s] != null ? +ov.sizes[s] : x)));
  const SZ = { ...SZC.closure, ...SZC.frontal };
  const COL = Object.fromEntries(OPT.colours.map(([n, x]) => [n, ov.colours?.[n] != null ? +ov.colours[n] : x]));

  const sale = S.sale ?? {};
  const salePrice = (p: any) => {
    if (!sale.on) return null;
    if (p.sale_price && p.sale_price < p.price) return +p.sale_price;
    const pc = +sale.percent || 0;
    return pc > 0 ? Math.round(p.price * (100 - pc) / 100 / 100) * 100 : null;
  };

  // 5) price every line
  if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 20) return bad(req, "Your cart is empty");
  let total = 0;
  const lines: { name: string; options: string; qty: number; unit: number }[] = [];
  for (const it of b.items) {
    const p = (prods ?? []).find((x: any) => x.id === Number(it?.id));
    if (!p) return bad(req, "One of the items is no longer available. Please refresh the page.", 409);
    if (p.sold_out) return bad(req, `${p.name} is sold out`, 409);
    const qty = Math.floor(Number(it.qty));
    if (!(qty >= 1 && qty <= 20)) return bad(req, "Check the quantity");
    const o = it.o ?? {}, kind = p.kind ?? "wig", colour = p.def_colour || "Natural black";
    const d = kind === "bundles" ? { style: "bundles", piece: "none", size: null, len: 18, gram: 100, colour }
      : kind === "piece" ? { style: null, piece: "frontal", size: "13x4", len: 18, gram: null, colour }
      : { style: "wig", piece: "frontal", size: "13x4", len: 18, gram: 200, colour };
    if (!has(COL, o.colour) || !has(LEN, o.len)) return bad(req, "Invalid options");
    if (kind === "piece") {
      if (o.piece !== "frontal" || !has(SZC.frontal, o.size)) return bad(req, "Invalid options");
    } else {
      if (!has(STY, o.style) || !has(PCS, o.piece) || !has(GRM, o.gram)) return bad(req, "Invalid options");
      if (o.piece === "none" ? (o.style !== "bundles" || o.size != null) : !has(SZC[o.piece], o.size)) return bad(req, "Invalid options");
    }
    const g = (m: Record<string, number>, a: unknown, z: unknown) => (m[String(a)] || 0) - (m[String(z)] || 0);
    const unit = (salePrice(p) ?? +p.price) + g(STY, o.style, d.style) + g(PCS, o.piece, d.piece) + g(SZ, o.size, d.size)
      + g(LEN, o.len, d.len) + g(GRM, o.gram, d.gram) + ((COL[o.colour] ?? 0) - (COL[d.colour] ?? 0));
    if (!(unit > 0)) return bad(req, "Invalid price");
    const a: string[] = [];
    if (kind !== "piece") { a.push(o.style === "wig" ? "Full wig" : "Bundles"); a.push(o.piece === "none" ? "No lace piece" : (o.piece === "closure" ? "Closure " : "Frontal ") + o.size); }
    else a.push("Frontal " + o.size);
    a.push(o.colour, o.len + "″"); if (kind !== "piece") a.push(o.gram + "g");
    lines.push({ name: p.name, options: a.join(" · "), qty, unit });
    total += unit * qty;
  }
  const { RATES } = await getRates(db, S);
  const minor = Math.round(total * RATES[payCur] * 100);
  const ref = "NX-" + now + "-" + Math.floor(Math.random() * 900 + 100);

  const row = { ref, status: "pending", ...c, currency: payCur, total_ngn: total, expected_minor: minor, items: lines, payment_method: method, recipient };
  const { error } = await db.from("orders").insert(row);
  if (error) return bad(req, "We could not save your order. Please try again.", 500);
  if (method !== "flutterwave") await notifyOwner(row, "NEW ORDER, awaiting payment");
  return out(req, { ref, currency: payCur, total_ngn: total, expected_minor: minor, items: lines });
});
