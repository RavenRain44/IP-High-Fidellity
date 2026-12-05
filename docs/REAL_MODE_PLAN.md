# LuMaCo real mode: architecture and rollout

The source and build support two modes on one site. This is an implementation inventory and rollout plan, not confirmation of a live deployment or production readiness:

- **Demo mode** (`/demo/`): the existing prototype in `frontend/`, unchanged. Fictional data in the browser, simulated integrations. Reached from the welcome page with **Try the demo**.
- **Normal mode** (`/`): the real-product implementation in `app/`, backed by Supabase Auth, database, Storage and Edge Functions. Accounts, integrations and recording require service configuration and live verification; source presence is not proof that a hosted flow works.

## Decisions

| Area | Choice | Why |
| --- | --- | --- |
| Frontend | React + TypeScript + Vite (`app/`), LuMaCo design tokens copied from the demo | Clean base for real data and security; the demo's layered scripts stay untouched |
| Auth, database, storage, server code | Supabase (Postgres, Auth, Storage, Edge Functions) | Free tier, row-level security enforces privacy in the database itself |
| Website hosting | Cloudflare Pages (`lumaco-bvs.pages.dev`, custom domain later) | Free, global CDN, builds from GitHub |
| Mobile | Installable web app (PWA) from the same site | Free, no app stores; same codebase |
| Sign-in | Google, Microsoft, email + password | Supabase Auth sign-in; mailbox/calendar connection is a separate OAuth flow |
| Email + calendar | Gmail + Google Calendar; Outlook + calendar via Microsoft Graph | First release |
| Speech-to-text | Deepgram (speaker labels) | Provider account required; confirm current pricing |
| Notes, contacts, promises | Claude via the Anthropic API, called only from Edge Functions | Replaces the demo's rule-based extraction |
| Phone calls / SMS | Proposed Twilio business-number integration | Not evidence of access to a device's ordinary call logs or texts |
| Meetings | Record in-person and phone meetings on the computer or phone | Builds on the demo's Capture flow |

## Accounts and teams

- Anyone can create a **standalone individual account** (personal workspace).
- A user can **create a team** (company). The creator is its owner.
- Owners/managers **invite** existing or new users by email. Joining a team never moves personal records: they stay in the personal workspace.
- Roles: `owner`, `manager`, `member`.
- Each record has a workspace (`personal` or a team) and a visibility: `private` (only the author), `managers` (author + team managers/owners), `team` (all team members).
- Rules enforced by Postgres row-level security, not just the UI:
  - private records are only ever readable by their author;
  - manager metrics and AI summaries read only `team`/`managers` records;
  - leaving a team removes access to that team's records immediately.

## Data model (first migration)

`profiles`, `teams`, `team_members`, `team_invites`, `companies`, `contacts` (+ `contact_identities` for verified emails/phones), `projects` (+ `project_contacts`), `interactions` (email, call, text, meeting, calendar, note; with source + provenance), `meetings` (transcript, AI notes, reviewed flag), `promises`, `integration_connections` (status and scopes only; tokens live in a server-only table), `audit_events`.

## Integrations: how each one works

| Integration | Flow | Server pieces |
| --- | --- | --- |
| Google | `google-connect` OAuth with `gmail.readonly` + `calendar.readonly`; optional calendar write permission | `accounts-sync` via `_shared/google.ts` and `_shared/sync-core.ts`: Gmail contact/date searches and bounded Calendar event-window polling |
| Microsoft | `microsoft-connect` OAuth with `Mail.Read`, `Calendars.Read`, `offline_access`; optional calendar write permission | `accounts-sync` via `_shared/microsoft.ts` and `_shared/sync-core.ts`: Outlook contact/date searches and Calendar view-window polling |
| Recording | Browser/phone microphone → upload to private Storage bucket → transcribe → delete audio by default | `transcribe` (Deepgram), `extract-notes` (Claude) |
| Twilio (proposed) | Business-number calls and SMS, subject to implementation and consent requirements | Proposed `twilio-voice`, `twilio-sms` webhooks; not established as working here |

Google/Microsoft tokens are encrypted server-side in `integration_secrets`; `_shared/tokens.ts` decrypts and refreshes access tokens and retains rotated refresh tokens. `calendar-add` uses the provider adapters for confirmed event creation. Current synchronization is polling with deduplication and contact backfill, **not** Gmail history cursors, Calendar sync tokens or Microsoft Graph delta queries. Those incremental protocols, Gmail Pub/Sub and Graph change notifications are future work, not implemented capabilities asserted by this plan.

Only **approved contacts** create relationship history, promises or reports (product rule). Everything else is sorted but not tracked.

## Rollout and source inventory

“Built” below means code exists, not that live services or production behavior have been verified. The numbered phases are historical planning categories; later entries already contain implementation and should not be rebuilt from scratch.

1. **Foundation** (implemented source): `app/`, welcome/sign-in/sign-up/reset/onboarding, app shell, teams + invites UI, database schema + RLS, demo at `/demo/`, PWA, Cloudflare config, setup guide.
2. **Contacts and capture**: real contacts/companies/projects CRUD, Capture panel with real recording, Deepgram transcription, Claude note extraction, review screen, project files.
3. **Google + Microsoft**: OAuth connect/disconnect, initial sync, incremental sync, approved-contact matching, Needs Attention + Open Promises from real data. *Built: Google (`google-connect`) and Microsoft (`microsoft-connect`), synced by `accounts-sync` and written to by `calendar-add` through provider adapters in `supabase/functions/_shared/`. Background sync: a `pg_cron` job (`lumaco-accounts-sync`, every 10 minutes) calls `accounts-sync` with the `SYNC_CRON_SECRET` header, and each account syncs about every 30 minutes even when nobody has LuMaCo open. The job reads `project_url` and `sync_cron_secret` from Supabase Vault; the function secret `SYNC_CRON_SECRET` must match the Vault value. Opening the dashboard still syncs right away when the last sync is over 15 minutes old.*
4. **Twilio**: business number, call recording with consent, SMS, call-duration engagement rule (>2:00).
5. **Teams**: manager view from shared records only, source-coverage reporting, audit trail, undo. *Built: Team Dashboard (`/app/team`, owners and managers) from team/managers-visible records only; per-person source coverage via `team_coverage()` (source types and sync freshness, never addresses or content; members see only their own); sync logs one `audit_events` row per timeline entry it adds, shared with the team only when it moved a shared contact's date; `undo_audit_event()` hides the entry (`interactions.undone_at`) and restores the contact's dates. Undo is on Integrations → Automatic updates and on contact timelines.*
6. **Hardening**: Playwright tests, error monitoring, data export/delete, privacy policy and terms, provider verification.
   - Built: `/privacy` and `/terms` (app/src/pages/Legal.tsx; fill in the `LEGAL` placeholders, and the pages show a draft notice until you do). Account page: **Download my data** (`export_my_data()`) and **Delete account** (`account-delete` Edge Function → `prepare_account_deletion()` → `auth.admin.deleteUser`). Team-shared contacts, companies, projects, promises and hand-written notes pass to the team owner; a departing owner's longest-standing manager (else member) becomes owner; solo teams are deleted.
   - Error log: `public.app_errors` (service role only), written by `log_client_error()` from the browser in production builds and by `logError()` in Edge Functions. Emails and tokens are scrubbed; per-user rate limit 30 per 10 min; a pg_cron job deletes rows older than 30 days. Read it in the Supabase SQL editor: `select created_at, source, location, message from app_errors order by created_at desc limit 50;`
   - Browser tests: `npm --prefix app run test:e2e` (Playwright, Firefox, desktop + phone size, against a fake Supabase in app/e2e/mock.ts).
   - Deepgram requests send `mip_opt_out=true` so recordings aren't used for Deepgram model training.
   - Still to do for Google verification: real values in `LEGAL`, privacy/terms URLs and a homepage on the OAuth consent screen, a demo video of the Gmail scope use, and the CASA security assessment for `gmail.readonly`.

## Things that need you (accounts and approvals)

See `docs/REAL_MODE_SETUP.md` for step-by-step instructions. You create these accounts yourself, and set the secret keys yourself; nothing secret goes into the repo.

1. Supabase project (free)
2. Cloudflare account (free) connected to the GitHub repo
3. Google Cloud project with an OAuth client (free)
4. Microsoft Entra (Azure) app registration (free)
5. Deepgram API key (confirm current pricing)
6. Anthropic API key (pay as you go)
7. Twilio account and number for the proposed integration (confirm current pricing)

## Limits to know before launch

- **Google/Microsoft**: verify current scope-review, consent, testing-user and tenant-admin requirements with the providers. Do not assume a personal or work account can connect just because the source supports it.
- **Twilio**: verify applicable messaging registration and consent requirements before implementing or enabling business calls/SMS. This plan does not establish working Twilio webhooks or call announcements.
- **Recording**: verify applicable consent requirements and actual device/browser behavior. Source for a recording flow does not prove background recording or live transcription works on a phone.
- **Service limits**: confirm current quotas, retention, inactivity policies and costs for every provider. Free-tier configuration is not evidence of suitability for a pilot or production.
