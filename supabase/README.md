# Accounts and sync backend (Supabase)

Accounts are optional. Both apps (this web app and the Android app) work fully without them; a build
without the two settings below simply has no sign-in.

| File | What |
|---|---|
| `migrations/20261215000000_sync.sql` | Tables `profiles`, `items`, `outfits`, `wears`; newest-edit-wins trigger; row level security; private `photos` bucket; `delete_account()` |
| `migrations/20261217000000_server_time.sql` | `server_time()`: the server clock, so clients can correct their own edit times |
| `migrations/20261230000000_least_privilege.sql` | Takes away table privileges that no client needs (`truncate`, which ignores row level security) |
| `migrations/20261230010000_photo_limits.sql` | Uploads only as `<user id>/<item id>.jpg`, at most 5000 per account |
| `migrations/20261230020000_ratings.sql` | Table `ratings`: thumbs up and down on outfits, with the same rules as the other tables |
| `tests/` + `../scripts/test-supabase.sh` | Isolation and sync-rule tests on a throwaway local Postgres with a stub of Supabase's `auth`/`storage` schemas |
| `SYNC_FORMAT.md` | The JSON both apps store in `data`, and the sync rules |

## One-time setup (by the project owner)

1. **Create a Supabase project** (free tier is enough) at https://supabase.com/dashboard. Pick a region near
   you. Free projects pause after 7 days without requests; restart them from the dashboard. The "Data access"
   defaults are fine: the migration grants the signed-in role what it needs itself, and turns on row level
   security, so "Grant API access to new tables automatically" can stay off.
2. **Run the migrations**, oldest first: Dashboard > SQL Editor > paste each file in `migrations/` > Run.
   (Or, with the Supabase CLI: `supabase link` then `supabase db push`.)
3. **Auth > URL configuration**:
   - Site URL: `https://mostafa-ahmed0.github.io/dress-me-web/`
   - Redirect URLs: `https://mostafa-ahmed0.github.io/dress-me-web/`, `http://localhost:5173/dress-me-web/`,
     `http://localhost:4173/dress-me-web/`, `com.wardrobematch.app://auth-callback` (keep this one: the app in
     `android/` comes back from Google with it too)
4. **Auth > Providers > Email**: on, "Confirm email" on, minimum password length 8.
5. **Google sign-in** (optional):
   - Google Cloud console > APIs & Services > OAuth consent screen (External; app name, support email,
     privacy policy URL `https://mostafa-ahmed0.github.io/dress-me-web/privacy.html`; scopes: email, profile, openid).
   - Credentials > Create OAuth client ID > **Web application**; authorised redirect URI:
     `https://<project-ref>.supabase.co/auth/v1/callback`. Put its client ID and secret into Supabase >
     Auth > Providers > Google.
   - Android needs nothing extra: it signs in through the browser (PKCE) with the same web client and returns
     via `com.wardrobematch.app://auth-callback`.
6. **Give the apps the public settings** (Project Settings > API Keys: Project URL and the **publishable**
   key `sb_publishable_…`; the legacy anon key also works until Supabase retires it in 2027. **Never** the
   secret / service_role key):
   - Web, GitHub: repository *variables* (not secrets) `SUPABASE_URL` and `SUPABASE_ANON_KEY`:
     `gh variable set SUPABASE_URL --repo Mostafa-Ahmed0/dress-me-web` (and the same for the key).
     Locally: copy `.env.example` to `.env.local`.
   - Android: see the Android README, "Accounts and sync".

## Shop-style pictures (optional)

`functions/shop-photo` has a garment redrawn by FLUX.2 klein 4B (Apache-2.0) on Cloudflare Workers AI. Its free plan is enough for about 80 pictures a day for everyone together; `take_shop_photo()` allows each account 60.

1. In Cloudflare, create an API token that may only use *Workers AI*.
2. Save it in Supabase under Edge Functions → Secrets as `CLOUDFLARE_AI_TOKEN`. It belongs nowhere else.
3. Create `functions/shop-photo/account.ts` with `export const ACCOUNT = '<your Cloudflare account id>';` (ignored by git).
4. Apply the migrations, then `supabase functions deploy shop-photo --no-verify-jwt`. The function checks the account itself, through the database.

## Testing the SQL locally

Needs PostgreSQL's `initdb`, `pg_ctl` and `psql` on PATH (no Docker needed):

```
bash scripts/test-supabase.sh
```
