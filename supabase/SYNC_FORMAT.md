# Sync format (version 1), shared by web and Android

Each synced record is a row `(user_id, id uuid, data jsonb, deleted, modified_at, server_updated_at)`;
the profile is one row per user without `id`/`deleted`. `id` is the record's **uid**, created on the
device that made the record and the same everywhere. Local numeric ids never leave a device.

## `data`

Colours are `"#RRGGBB"` strings (alpha is always opaque). Enum values are the Kotlin enum names.

```jsonc
// items (+ column photo_path = "<user_id>/<uid>.jpg", in bucket "photos", JPEG)
{ "v": 1, "name": "Navy tee" | null, "category": "T_SHIRT",
  "colors": [{ "color": "#1F2A44", "proportion": 0.82 }],   // dominant first
  "warmth": 1..5, "formality": "CASUAL", "pattern": "SOLID", "waterResistant": false,
  "seasons": ["SUMMER"], "favorite": false, "createdAt": 1765800000000,
  "photoAt": 1765900000000 }   // only if the photo was changed later: a device whose own photoAt is lower fetches the photo again
// optional "away": true = in the wash, not suggested. Missing: the reader keeps what it has (Android leaves it out)
// optional "stored": true = put away for long: kept with its history, never counted or suggested. Missing: as with "away"
// optional "kind": more exact than the category, such as "JOGGERS" within TROUSERS (`SPECIALS` in src/engine/model.ts); "" = none. Missing: as with "away";
// one that does not belong to the category counts for nothing
// outfits
{ "v": 1, "name": null, "items": ["<item uid>", ...], "createdAt": 1765800000000 }
// wears
{ "v": 1, "date": "2026-12-15", "items": ["<item uid>", ...], "createdAt": 1765800000000 }
// ratings: a thumb on an outfit; it teaches the order of suggestions (web only so far, Android ignores the table)
{ "v": 1, "items": ["<item uid>", ...], "liked": true, "occasion": "CASUAL" | "SMART_CASUAL" | "FORMAL" | null, "createdAt": 1765800000000 }
// profiles
{ "v": 1, "skinTone": "#C68E6A" | null, "undertone": "WARM" | "COOL" | "NEUTRAL" | null,
  "favoriteColors": ["#..."], "avoidColors": ["#..."], "temperatureUnit": "CELSIUS" | "FAHRENHEIT",
  "location": { "name", "latitude", "longitude", "region"?, "country"? } | null, "onboardingComplete": true,
  "week": { "days": { "2027-01-06": ["<item uid>", ...] }, "occasions": { "5": "FORMAL" } } }
// also "trip": the planned trip as { "at": <epoch ms>, "place", "style", "occasion", "days": [{ "date", "weather", "items": ["<uid>"], "score" }], "packed": ["<uid>"] },
// or { "at", "until" } once removed. The highest "at" wins, whichever profile is newer. Missing: the reader keeps what it has.
// "week" also has "names": { "2027-01-23": "A wedding" }, what a day is for. Missing: the reader keeps what it has for days that are still there.
// "week": outfits the user chose for a day, and the occasion of each weekday (0 = Sunday). Missing: the reader keeps what it has (Android leaves it out).
```

Readers ignore unknown fields, and skip records they cannot use (e.g. a category from a newer app). Other unknown
values fall back: formality to the category's default, pattern to `SOLID`, seasons are dropped, undertone to null,
temperature unit to the device's own.
An outfit or wear entry whose items are all unknown is skipped, and so is a rating with any unknown item. Deleting an item
deletes the ratings that include it.

## Rules

- `modified_at` is when the user made the change (device clock). **Newest edit wins**: the server ignores
  an upsert older than the stored row (trigger `sync_stamp`), and a device ignores pulled rows older than
  its own unpushed change. Clocks more than 10 minutes ahead are clamped by the server.
- Edit times use the device clock **corrected to the server's**: each sync starts with `rpc('server_time')`,
  the client stores `offset = server − (sent + received) / 2` (ignored under 1 s; kept across restarts) and
  stamps later edits with `now + offset`. Without this, a device whose clock runs behind loses edits to
  older ones made elsewhere. A server without `server_time()` leaves the offset unchanged.
- An edit's time is always after the record's previous `modified_at` (`max(now, previous + 1)`), so an edit made
  after the clock was corrected backwards is not lost. On a first sync, local times in the future are lowered to now.
- Deletions are tombstones (`deleted = true`, `data = null`); deleting an item also removes its photo.
  A device whose newer edit beats a pulled tombstone uploads the item's photo again.
- `server_updated_at` is set by the server. Devices pull rows with `server_updated_at >= cursor - 5 s`
  (overlap for rows committed out of order; applying a row twice is harmless), items first.
- Each run: pull items, outfits, wears, profile; then push pending changes (items with photos first).
- Items are pulled and pushed in batches of 24, with up to 6 photos at once; the cursor moves after each batch, so a
  dropped connection continues from there. A run ends only when no transfer is in progress any more.
- A shop-style picture lies beside the photo as `<user_id>/<uid>.shop` (WebP or PNG, transparent). `"shopAt"` in the item says when it was made;
  a device that has another value fetches it. `0`: there is none (any more). `-1`: the user went back to the photo, so no device draws one by itself.
- The server accepts photos only as `<user_id>/<uid>.jpg` or `.shop` (lower-case UUIDs, at most 3 MB) and at most 5000 per account.
- First sync of a device with an account (or with a different account than last time): every local
  record is marked pending, so the device's wardrobe is merged into the account.
- Sign-out: pending changes are pushed first (if online); the device forgets the account and cursors; the user chooses to keep or remove local data. Removing it while
  changes are still unsynced (offline, or the push failed) needs a second confirmation.
- Account deleted on another device: each sync first asks the auth server for the user; on `user_not_found` the device
  signs out, says so and keeps its local data. Any other error does not sign out.
- Delete account: remove `photos/<user_id>/*` through the Storage API, then `rpc('delete_account')`.
