# Setup guide

Everything works locally in **test mode** with no accounts. Follow these steps only to go live.
Paste secrets into `.env.local` (local) or Vercel → Settings → Environment Variables — never into chat
or git.

## 0. Local development
1. `npm install`
2. `copy .env.example .env.local` (PowerShell: `Copy-Item .env.example .env.local`)
3. `npm run dev` → http://localhost:3400 → **Continue as demo manager**
4. Optional: put a `GEMINI_API_KEY` in `.env.local` to use real Gemini instead of the mock (emails still
   stay in the mock outbox while `APP_MODE=test`).
5. Optional: drop the Figma hero photo as `public/creator-spotlight.png` (export it from the Figma Make
   file's `public/` folder) — the overview hero shows it automatically; otherwise abstract art is used.

## 1. Supabase (database, auth, private storage, cron)

> The reference project is in Tokyo; the app connects through the transaction pooler
> `aws-0-ap-northeast-1.pooler.supabase.com:6543` (the direct `db.` host is IPv6-only on Vercel).
1. https://supabase.com/dashboard → **New project** (region: Mumbai `ap-south-1` recommended).
2. **Connect** (top bar) → copy the **Session pooler** URI (port 5432) for migrations and the
   **Transaction pooler** URI (port 6543) for the app. Replace `[YOUR-PASSWORD]`.
3. Apply migrations from your machine:
   `$env:DATABASE_URL="<session pooler URI>"; npm run db:migrate`
   (or paste the two files in `supabase/migrations/` into **SQL Editor** in order). This creates all
   tables, constraints, the budget trigger, RLS policies and the private `workbooks` bucket.
4. **Project Settings → API**: copy `Project URL` → `NEXT_PUBLIC_SUPABASE_URL`, `anon public` →
   `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `service_role` → `SUPABASE_SERVICE_ROLE_KEY` (server only).
5. **Authentication → Users → Add user → Create new user**: the brand manager's email + password
   (tick *Auto confirm*). Then either set `MANAGER_ALLOWLIST=that@email` or, in SQL Editor:
   `insert into profiles (email, name, role) values ('that@email', 'Priya', 'admin');`
6. **Database → Extensions**: enable `pg_cron` and `pg_net`.
7. After the app is deployed (step 4), schedule the job processor (every minute) — either run
   `scripts/setup-cron.mts` (stores `CRON_SECRET` in Supabase Vault) or edit and run
   `docs/deployment/supabase-cron.sql` in SQL Editor.

## 2a. Gmail via Google OAuth (simplest way to send real emails)
The app sends from your own Gmail and reads creator replies from that inbox (only messages that
belong to an invitation are stored; everything else is skipped). No domain or DNS needed.
1. https://console.cloud.google.com → project picker → **New project** (e.g. `glowleaf-deals`).
2. **APIs & Services → Library** → search **Gmail API** → **Enable**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform): User type **External**,
   app name `Glowleaf Creator Deals`, your email as support + developer contact. Under
   **Audience → Test users** add the Gmail address you will send from (and any manager who signs in).
4. **Data access → Add scopes**: `.../auth/gmail.send`, `.../auth/gmail.readonly`, `openid`, `email`.
5. **Clients → Create client** → *Web application*. Authorised redirect URIs:
   `https://YOUR-APP.vercel.app/api/auth/google/callback` and
   `http://localhost:3400/api/auth/google/callback`. Copy the Client ID and secret.
6. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GMAIL_ADDRESS`, `EMAIL_PROVIDER=gmail`,
   `MANAGER_ALLOWLIST=<your gmail>`, `EMAIL_ALLOWLIST=<your own test inboxes>`, `APP_MODE=live`.
7. Redeploy, sign in with Google, open **Settings → Gmail → Connect Gmail**, approve, then
   **Send test email to me**. Upload a roster whose creator emails are your own inboxes, reply from
   them, and watch the deal update (the inbox is checked every minute by the cron, or press
   **Check inbox now**). Then set `EMAIL_ALLOWLIST=*`.
Notes: while the consent screen is in *Testing*, Google expires the refresh token after 7 days —
just click **Reconnect Gmail**. Gmail limits a personal account to about 500 recipients a day.
Tokens are stored encrypted (AES-256-GCM, keyed from `SESSION_SECRET`).

## 2. Resend (alternative: sending, inbound replies, webhooks)
1. https://resend.com → **Domains → Add domain** (e.g. `mail.yourdomain.com`), add the DNS records
   shown, wait for **Verified**. Set `RESEND_FROM_EMAIL="Glowleaf Creators <creators@mail.yourdomain.com>"`.
2. **Receiving**: on the domain (or a dedicated subdomain such as `inbound.yourdomain.com`) enable
   receiving and add the MX record Resend shows. Set `RESEND_INBOUND_DOMAIN=inbound.yourdomain.com`.
   Replies go to `reply+<token>@inbound.yourdomain.com`.
3. **API Keys → Create API key** (Full access, or Sending + Receiving) → `RESEND_API_KEY`.
4. **Webhooks → Add endpoint**: `https://YOUR-APP.vercel.app/api/webhooks/resend`; events:
   `email.received`, `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`,
   `email.complained`, `email.failed`, `email.suppressed`. Copy the signing secret (`whsec_…`) →
   `RESEND_WEBHOOK_SECRET`.
5. **Safety:** set `EMAIL_ALLOWLIST` to your own test inboxes first. Only after an end-to-end check,
   change it to `*`.

## 3. Gemini
https://aistudio.google.com/apikey → **Create API key** → `GEMINI_API_KEY`. `GEMINI_MODEL` defaults to
`gemini-3.6-flash`; set it to any model your key can use.

## 4. Vercel
1. Push to GitHub (step 5), then https://vercel.com/new → import the repo (framework: Next.js).
2. **Settings → Environment Variables** (Production): everything in `.env.example`, with
   `APP_MODE=live`, `APP_BASE_URL=https://YOUR-APP.vercel.app`, `DATABASE_URL=<transaction pooler URI>`,
   `SESSION_SECRET` (32+ random chars), `CRON_SECRET` (`openssl rand -hex 32`).
   For a hosted **test-mode demo**, keep `APP_MODE=test` but still set `DATABASE_URL` — without it the
   demo database lives in `/tmp` and resets between serverless instances.
3. **Deploy**. Region is pinned to Tokyo (`hnd1`) in `vercel.json`, next to the Supabase project (ap-northeast-1); change both together.
4. Check `https://YOUR-APP.vercel.app/api/health` — every integration should show configured.
5. Run step 1.7 (Supabase Cron) with the deployed URL.

## 5. GitHub
The folder is already a git repository (branch `main`, nothing committed yet).
1. https://github.com/new → create an empty repo (no README).
2. In a terminal in this folder:
   `git add -A; git commit -m "Creator Deal Dashboard"; git remote add origin https://github.com/<you>/<repo>.git; git push -u origin main`
   `.env*`, `.data/` and `.vercel/` are git-ignored.

## 6. Live verification checklist
- [ ] `/api/health` shows `status: ok`, `liveEmail: true`, `resendWebhookSecret: true`, `cronSecret: true`
- [ ] Upload a 1-creator workbook whose creator email is your own test inbox (allow-listed)
- [ ] Outreach arrives with subject `[INV-…] Glowleaf Creator Collaboration`; Reply-To is `reply+…@inbound…`
- [ ] Reply "Yes, that works" → dashboard shows CONFIRMED within a minute; confirmation email arrives
- [ ] Reply from a different address → appears under Activity → Quarantined
- [ ] Summary email `Creator outreach summary` arrives once
- [ ] Then widen `EMAIL_ALLOWLIST`
