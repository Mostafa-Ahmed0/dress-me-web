# Accounts and sync backend (Supabase)

Accounts are optional. Both apps (this web app and the Android app) work fully without them; a build
without the two settings below simply has no sign-in.

| File | What |
|---|---|
| `migrations/20261215000000_sync.sql` | Tables `profiles`, `items`, `outfits`, `wears`; newest-edit-wins trigger; row level security; private `photos` bucket; `delete_account()` |
| `tests/` + `../scripts/test-supabase.sh` | Isolation and sync-rule tests on a throwaway local Postgres with a stub of Supabase's `auth`/`storage` schemas |
| `SYNC_FORMAT.md` | The JSON both apps store in `data`, and the sync rules |

## One-time setup (by the project owner)

1. **Create a Supabase project** (free tier is enough) at https://supabase.com/dashboard. Pick a region near
   you. Free projects pause after 7 days without requests; opening the app wakes them.
2. **Run the migration**: Dashboard > SQL Editor > paste `migrations/20261215000000_sync.sql` > Run.
   (Or, with the Supabase CLI: `supabase link` then `supabase db push`.)
3. **Auth > URL configuration**:
   - Site URL: `https://mostafa-ahmed0.github.io/dress-me-web/`
   - Redirect URLs: `https://mostafa-ahmed0.github.io/dress-me-web/`, `http://localhost:5173/dress-me-web/`,
     `http://localhost:4173/dress-me-web/`, `com.wardrobematch.app://auth-callback`
4. **Auth > Providers > Email**: on, "Confirm email" on, minimum password length 8.
5. **Google sign-in** (optional):
   - Google Cloud console > APIs & Services > OAuth consent screen (External; app name, support email,
     privacy policy URL `https://mostafa-ahmed0.github.io/dress-me-web/privacy.html`; scopes: email, profile, openid).
   - Credentials > Create OAuth client ID > **Web application**; authorised redirect URI:
     `https://<project-ref>.supabase.co/auth/v1/callback`. Put its client ID and secret into Supabase >
     Auth > Providers > Google.
   - For Android: Credentials > Create OAuth client ID > **Android**, package `com.wardrobematch.app` and the
     SHA-1 of the release keystore (see the Android README, "Release signing"). Then add the **web** client ID
     to Supabase > Auth > Providers > Google > "Authorized Client IDs" too (Android sends a Google ID token
     whose audience is the web client).
6. **Give the apps the public settings** (Project Settings > API: Project URL and the anon / publishable key;
   **never** the service_role / secret key):
   - Web, GitHub: repository *variables* (not secrets) `SUPABASE_URL` and `SUPABASE_ANON_KEY`:
     `gh variable set SUPABASE_URL --repo Mostafa-Ahmed0/dress-me-web` (and the same for the key).
     Locally: copy `.env.example` to `.env.local`.
   - Android: see the Android README, "Accounts and sync".

## Testing the SQL locally

Needs PostgreSQL's `initdb`, `pg_ctl` and `psql` on PATH (no Docker needed):

```
bash scripts/test-supabase.sh
```
