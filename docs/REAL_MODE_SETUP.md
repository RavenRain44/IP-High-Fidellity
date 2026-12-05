# Setting up LuMaCo normal mode

You create these accounts yourself; LuMaCo's code never needs your passwords. Secret keys go into
the provider dashboards or local `.env` files that git ignores, never into the repository.

Prefer to have Claude in Chrome do the dashboard clicking? Use the paste-ready prompts in
[CLAUDE_IN_CHROME_SETUP.md](CLAUDE_IN_CHROME_SETUP.md).

This guide configures the implementation already in `app/` and `supabase/`; it is not evidence that a hosted instance or provider connection works. Steps 1–3 cover app authentication. Connecting mail/calendar is a separate OAuth flow described below, not something still to be built. Provider dashboard labels, account limits and prices must be checked with the provider before setup.

## 1. Supabase (database, sign-in, storage) — free

1. Create an account at <https://supabase.com> and a new project named `lumaco`. Pick the region closest to your users and save the database password somewhere safe.
2. In **Project Settings → API**, copy the **Project URL** and the **anon / publishable key**.
3. In this repo, copy `app/.env.example` to `app/.env.local` and paste those two values.
4. Apply the database schema from the repo root:
   ```bash
   supabase login
   ```
   ```bash
   supabase link --project-ref YOUR-PROJECT-REF
   ```
   ```bash
   supabase db push
   ```
5. In **Authentication → URL Configuration**, set:
   - **Site URL**: `https://lumaco-bvs.pages.dev` (or your custom domain later)
   - **Redirect URLs**: `http://localhost:5173/**`, `https://lumaco-bvs.pages.dev/**`, `https://*.lumaco-bvs.pages.dev/**`
6. In **Authentication → Sign In / Providers → Email**, keep **Confirm email** on and set the minimum password length to 8.
7. Free projects send only a few auth emails per hour. Before inviting real users, add your own SMTP in **Authentication → Emails → SMTP Settings** (e.g. Resend's free tier).

Run it locally:

```bash
npm --prefix app ci
```
```bash
npm --prefix app run dev -- --host 127.0.0.1
```

Then open <http://127.0.0.1:5173>. Include this exact local origin in the allowed redirect configuration when testing. Email sign-up and teams require the configured Supabase project and applied migrations; Google and Microsoft sign-in also require steps 2 and 3. Verify each flow rather than assuming configuration succeeded.

## 2. Google sign-in — free

1. At <https://console.cloud.google.com>, create a project named `LuMaCo`.
2. **APIs & Services → OAuth consent screen**: External, app name `LuMaCo`, your support email, and your Supabase domain (`YOUR-PROJECT-REF.supabase.co`) under authorized domains. Leave it in **Testing** and add yourself and pilot users as test users.
3. **Credentials → Create credentials → OAuth client ID → Web application**:
   - Authorized JavaScript origins: `http://localhost:5173`, `https://lumaco-bvs.pages.dev`
   - Authorized redirect URI: `https://YOUR-PROJECT-REF.supabase.co/auth/v1/callback`
4. In Supabase **Authentication → Sign In / Providers → Google**, enable it and paste the client ID and secret.

The existing Gmail/Calendar integration can reuse this project. Enable the Gmail and Calendar APIs and configure the separate connection flow below.

## 3. Microsoft sign-in — free

1. At <https://entra.microsoft.com>, go to **App registrations → New registration**, name `LuMaCo`.
2. Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**.
3. Redirect URI (Web): `https://YOUR-PROJECT-REF.supabase.co/auth/v1/callback`.
4. **Certificates & secrets → New client secret**; copy the secret's **Value** (shown once).
5. In Supabase **Authentication → Sign In / Providers → Azure**, enable it, paste the Application (client) ID and the secret, and leave **Azure Tenant URL** blank so work, school and personal accounts can all sign in.

## Mail and calendar connections (already implemented)

App sign-in uses Supabase Auth (`google` / `azure` in `app/src/pages/Auth.tsx`). Mail/calendar access uses the separate `google-connect` and `microsoft-connect` Edge Functions. A successful sign-in alone does not grant mailbox access.

- Add `https://YOUR-PROJECT-REF.supabase.co/functions/v1/google-connect` to the Google OAuth client's redirect URIs, in addition to the Auth callback above.
- Add `https://YOUR-PROJECT-REF.supabase.co/functions/v1/microsoft-connect` as a Web redirect URI for the Microsoft registration, in addition to its Auth callback.
- Deploy the required Edge Functions from `supabase/functions/` to the intended project, including the connect functions, `accounts-sync` and `calendar-add`. Apply the repository migrations first. This guide does not establish whether any hosted functions or migrations are already deployed.
- Configure server-only secrets: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY` and the intended `APP_URL`. The encryption key is a base64-encoded 32-byte key, as required by `_shared/crypto.ts`. Keep it stable for existing encrypted tokens; never put these secrets in `VITE_` variables or commit them.
- The provider adapters request mail/calendar read permissions; calendar write access is requested separately when the user opts in. Tokens are encrypted in server-only `integration_secrets`; `_shared/tokens.ts` handles refresh. Verify connection, sync and disconnect with approved pilot accounts before calling them live.
- Background polling needs the migration's `pg_cron`/`pg_net` support, Vault entries `project_url` and `sync_cron_secret`, and a matching Edge Function secret `SYNC_CRON_SECRET`. The scheduled request uses `x-sync-secret`. The timer runs every 10 minutes and selects accounts due roughly every 30 minutes; without the prerequisites, scheduling alone does not prove synchronization.

No real credentials are needed for local automated checks: Playwright uses `app/e2e/mock.ts` and fake Supabase values, not live accounts. It requires an already installed Playwright Firefox; its server binds to `127.0.0.1:5179` and never reuses an existing server.

## 4. Cloudflare Pages (website hosting) — free

1. Create an account at <https://dash.cloudflare.com>.
2. **Workers & Pages → Create → Pages → Connect to Git**, choose this GitHub repository.
3. Build settings:
   - Framework preset: **None**
   - Root directory: `app`
   - Build command: `npm run build`
   - Build output directory: `dist`
4. Environment variables (Production and Preview): `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (same values as `app/.env.local`).
5. Name the project `lumaco`. Cloudflare picks the address; ours is `https://lumaco-bvs.pages.dev` because `lumaco.pages.dev` was taken. Every branch and pull request also gets its own preview URL.

The build packages the app at `/` and the demo at `/demo/`. Hosting availability and deployed configuration must be verified separately; a successful local build does not establish that either hosting workflow is live.

## 5. Install on phones (installable web app)

No app store needed. Once deployed:

- **iPhone**: open the site in Safari → Share → **Add to Home Screen**.
- **Android**: open in Chrome → menu → **Install app**.

## 6. Other service accounts

These are separate from the already implemented Google/Microsoft connections. Account availability and current costs need provider confirmation; creating an account does not verify the associated app flow.

| Service | What to create | Cost |
| --- | --- | --- |
| Deepgram | <https://console.deepgram.com>: an API key | Check current pricing |
| Anthropic | <https://console.anthropic.com>: an API key | Check current pricing |
| Twilio | <https://www.twilio.com>: account + a phone number; confirm applicable messaging registration requirements | Check current pricing |

These keys are stored as Supabase Edge Function secrets (`supabase secrets set NAME=value`), never in the browser or the repo.
