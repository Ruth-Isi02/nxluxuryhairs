# NX Luxury Hairs: do these in order

Tick each box only when it is done. Do not skip ahead. If anything fails, stop and send me the exact message you see.

Your Supabase project ID: `dstepfzlhfjrhfcoyzxx`
Project URL: `https://dstepfzlhfjrhfcoyzxx.supabase.co`

Files in this folder
- `website/` : index.html, admin.html, check.html, config.js (already filled with your URL and public key)
- `supabase/` : the .sql files and the two functions
- `github-workflow/keepalive.yml` : keeps the free Supabase project awake

---

## PART 1. Database (Supabase > SQL Editor)

Both files below are safe to run more than once.

- [ ] 1. Open `supabase/update-2.sql`, copy everything, paste in SQL Editor, click **Run**. (If you have never run setup.sql in this project, run `setup.sql` first instead, with the admin email changed on the last line.)
- [ ] 2. Open `supabase/update-3.sql`, copy everything, paste, **Run**.
  After this the admin needs the 6-digit code from your authenticator app. That is step 4.
- [ ] 3. Authentication > Users: make sure the admin user exists (the same email that is in the `admins` table), password set, **Auto confirm** ticked.

## PART 2. Functions (Supabase > Edge Functions)

- [ ] 4. **Deploy a new function** named exactly `create-order`. Paste all of `supabase/functions/create-order/index.ts`. Deploy. Open its settings: **Verify JWT = OFF**.
  (If it already exists: open it, replace all code, Deploy.)
- [ ] 5. Same for `flutterwave-webhook` with `supabase/functions/flutterwave-webhook/index.ts`. **Verify JWT = OFF**.
- [ ] 6. Edge Functions > **Secrets**. Add these (names must be exact). Skip any you do not have yet.

| Secret name | Value | Needed? |
|---|---|---|
| `NX_SERVICE_KEY` | the `sb_secret_...` key from Project Settings > API Keys | **Yes** |
| `FLW_SECRET_KEY` | Flutterwave secret key (FLWSECK...) | Yes, for card payments |
| `FLW_SECRET_HASH` | a long random text you invent; use the SAME text in Flutterwave | Yes, for card payments |
| `RESEND_API_KEY` | key from resend.com | For email alerts |
| `NOTIFY_EMAIL` | email that should receive order alerts | For email alerts |
| `TURNSTILE_SECRET` | Cloudflare Turnstile secret key | Only if you use the captcha (step 9) |
| `CALLMEBOT_PHONE`, `CALLMEBOT_KEY` | see callmebot.com (optional) | Optional |
| `ALLOWED_ORIGINS` | your live site address(es), comma separated | Add later, at go-live |

The secret keys never go in website files and are never sent to anyone, including me.

## PART 3. Flutterwave (use TEST mode first)

- [ ] 7. Flutterwave dashboard > Settings > API Keys: copy the **public key** (FLWPUBK...) and **secret key** (FLWSECK...).
- [ ] 8. Settings > Webhooks:
  - URL: `https://dstepfzlhfjrhfcoyzxx.supabase.co/functions/v1/flutterwave-webhook`
  - Secret hash: the same text you saved as `FLW_SECRET_HASH`.
  Save.
- [ ] 9. (Optional but recommended) Cloudflare > Turnstile > add widget. Add your site's address as the hostname. Site key goes in `website/config.js` (`turnstileSiteKey`). Secret key goes in the `TURNSTILE_SECRET` secret. Leave both empty if you want to skip it for now. Never do only one of them.

## PART 4. Put the website files online

- [ ] 10. Upload `website/index.html`, `website/admin.html`, `website/check.html`, `website/config.js` to your site (GitHub repo or your host), replacing the old ones. Do NOT touch the `media` folder.
- [ ] 11. Wait about a minute. Open your site with a hard refresh (Ctrl+F5, or a private tab on a phone).

## PART 5. Health check

- [ ] 12. Open `yoursite/check.html` and press **Run the check**. Every line must be green (✓). The first red line is the problem. Send it to me.
  Yellow lines about Flutterwave or bank transfer just mean you have not set them in the admin yet (step 14).

## PART 6. Admin set-up (yoursite/admin.html)

- [ ] 13. Sign in with the email and password. First time: scan the QR with Google Authenticator (or type the key: Time based), enter the 6 digits.
- [ ] 14. Sale & settings, in this order, pressing Save in each card:
  - [ ] Shop details: WhatsApp number as `2348012345678` (digits only)
  - [ ] Payments: Bank transfer on + bank name + account name + account number. Flutterwave on + public key. **Save payment settings**.
  - [ ] Option prices: replace the sample numbers with real ones. Save.
  - [ ] Exchange rates: margin (2 is a good start). Save.
  - [ ] Logo: upload the logo.
  - [ ] Reels: add videos, order them, **Save reels**.
- [ ] 15. Products tab: delete the sample products, add the real ones with real prices.

## PART 7. Test every way of paying

Use a different browser or phone as a customer.

- [ ] 16. Order with **bank transfer**. You should see the bank details. In the admin the order shows as pending, and you get an alert.
- [ ] 17. Order with **WhatsApp**. WhatsApp opens with the order text.
- [ ] 18. Order with **Flutterwave** in naira using a Flutterwave test card. The order must turn **paid** by itself within seconds.
- [ ] 19. Switch to **USD** and **GHS**, check the prices look sensible, and place a Flutterwave test order in dollars.
- [ ] 20. Try an order for someone else (tick "ordering for someone else"). The recipient's details must show in the admin.
- [ ] 21. In the admin: press **Mark as paid** on the transfer order, then **Mark as shipped**, then download a backup (Sale & settings > Backup).
- [ ] 22. Delete all your test orders (Supabase > Table Editor > orders) before launch.

## PART 8. Go live (when the owner's accounts are ready)

- [ ] 23. Host the site on **Cloudflare Pages** (free, allowed for shops). Not Vercel Hobby, not GitHub Pages: both forbid running a shop on their free plans.
- [ ] 24. Buy the domain in the owner's name and connect it to the host.
- [ ] 25. Add the domain in: Turnstile hostnames, the `ALLOWED_ORIGINS` secret, Supabase > Authentication > URL Configuration, Flutterwave business profile.
- [ ] 26. Flutterwave: once the account is approved, switch to **live** keys. Paste the live public key in the admin, and replace `FLW_SECRET_KEY` in Supabase. Webhook URL and hash stay the same.
- [ ] 27. **Delete `check.html`** from the site.
- [ ] 28. Keep-alive: GitHub repo > Settings > Secrets and variables > Actions > add `SUPABASE_URL` and `SUPABASE_ANON_KEY` (the publishable key). Then Add file > Create new file named `.github/workflows/keepalive.yml`, paste `github-workflow/keepalive.yml`. Run it once from the Actions tab.
- [ ] 29. Hand over: the owner has her own Flutterwave, Supabase, domain and Resend accounts, and the authenticator on **her** phone.

## Every month (10 minutes)
Admin > Sale & settings > Backup: download both files and save them. Make one small test order. Check Supabase for warning emails.

## If something breaks
1. Open `check.html` first (re-upload it if you removed it).
2. Supabase > Edge Functions > `create-order` > Logs: find the newest `create-order rejected:` line.
3. Send me the first red line and the log line.
