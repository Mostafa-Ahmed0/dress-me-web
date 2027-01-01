# Wardrobe Match (web)

The mobile web version of Wardrobe Match, an outfit-matching app. It is a port of the native Android app and works the same way in a phone browser. You can also install it to the home screen.

- **Wardrobe.** Photograph a garment, or pick one or several photos. The app finds the garment's main colours and names them ("navy", "camel"). It also guesses what the piece is, on the device; you confirm the kind and can adjust warmth, formality, pattern, water resistance, name and seasons. From 8 items on, you can search by name, kind or colour.
- **Pictures without background.** New photos lose their background by themselves; older ones with one tap in the wardrobe. An item can always show its photo again. It runs on the device ([U²-Net small](public/models/LICENSES.txt), 8 MB downloaded on first use); photos are not sent anywhere for it and are always kept. Cut-outs stay on the device: they are not synced or part of backups.
- **Shop-style pictures (optional, off by default, needs an account).** An image model redraws each piece as in an online shop. Only the piece without its background is sent, through the project's server to Cloudflare Workers AI. For a piece that cannot be cut out cleanly, the app shows the photo and asks before sending it. Pictures with another colour than the piece are not taken, and your own photo is one tap away. Switched on in the profile or with *Make a shop picture* on an item. Made per device, up to 60 a day.
- **Today.** Outfits for today's weather, from Open-Meteo, for your approximate location or a city you search. You can also set the temperature and conditions by hand and then switch back to live weather.
- **From any other app.** With the app installed, share a picture to it (in a browser, hold a shop's picture down, then *Share image*): it asks whether the piece is yours already or goes on the wish list. iPhones do not offer this to web apps.
- **Match this.** Open any item to see outfits built around it, each with a score out of 100 and the reasons behind it. *Better with…* says what would improve the outfit.
- **Ideas.** Pieces that would unlock more outfits from what you already own.
- **What if I bought…** Pick a kind of garment and a colour and see how many good new outfits it would make with your own clothes, compared across colours.
- **Profile.** Your skin tone on the Monk scale (or sampled from a selfie), your undertone, favourite colours and colours to avoid, and a personal palette.
- **Your own outfits.** Put pieces together by hand with a live score, name the outfit and change it later.
- **In the wash.** Mark clothes that cannot be worn right now; they are not suggested until they are back.
- **Put away.** Clothes in storage or no longer worn keep their history, but are not counted or suggested.
- **Notes.** Write down a brand, a size or a link to the shop on a piece's page; the wardrobe search finds it.
- **Wear log.** Give a piece a price and the app shows what it costs each time you wear it. Tap *Wear this* on an outfit or *Wear today* on a single piece to log it, or pick what you wore on an earlier day in the history (Plan tab). History shows a calendar, what you wear most and what you haven't worn lately. Today and Match then move outfits with recently worn pieces further down.
- **Your taste.** Thumbs up and down on outfits, or a quick round of swipes, teach the app which pieces and colour pairs you like. Suggestions are re-ordered; the scores stay the same.
- **My week.** On the Plan tab, *Plan my week* gives an outfit for each of the next seven days from the forecast and the occasion you set per weekday. Clothes rest between days, choices stay, and any day can show another. The plan is kept on the device.
- **Trip planner.** On the Plan tab, *Plan a trip* takes a destination and dates (up to 14 days, within the 16-day forecast) and picks an outfit per day, either with as few pieces to pack as it can or with a fresh top every day, for an occasion if you set one. The packing list can be shared.
- **Account and sync (optional).** Keeps your wardrobe the same on several devices and in the Android app. See [Data and privacy](#data-and-privacy).

| Score | Label |
|---|---|
| 90–100 | Great match |
| 80–89 | Good match |
| 65–79 | Fair match |
| 0–64 | Weak match |

## Run it

Needs Node 22.12 or newer (CI uses Node 24).

```
npm install
npm run dev        # development server
npm run build      # type-check and production build into dist/
npm run preview    # serve dist/ at http://localhost:4173/dress-me-web/
npm test           # unit tests (Vitest)
npm run test:e2e   # mobile end-to-end tests (Playwright, Pixel 5 emulation; Open-Meteo and the account server are faked)
```

Before the first `test:e2e`, run `npx playwright install chromium` once. The app is built for the base path `/dress-me-web/`. `.github/workflows/pages.yml` builds it and deploys `dist` to GitHub Pages on every push to `main`, once the unit, browser and database tests (`tests.yml`) have passed. Other branches and pull requests run the same tests without deploying.

## Data and privacy

- **Without an account (the default), everything stays in this browser on this device.** Garments, photos, saved outfits and the wear log are kept in IndexedDB. The profile and the last weather are kept in localStorage. No analytics, no external fonts.
- **Optional account and sync** (Profile → Your data → Sign in to sync across devices): sign in with Google or email + password to sync the wardrobe, photos, saved outfits, wear log and profile between devices (this app and the Android app). Data is stored in Supabase with row level security (each account can only read its own rows and photos). Changes made offline are uploaded when you are back online, and signing out warns you before it removes changes that were not uploaded yet. Signing out lets you keep or remove the copy in this browser; **Delete account** removes the account and everything synced to it. See the [privacy policy](https://mostafa-ahmed0.github.io/dress-me-web/privacy.html) and [`supabase/README.md`](supabase/README.md) for the backend and its one-time setup. A build without `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` has no sign-in at all.
- Published builds carry a content security policy: the page runs only the app's own scripts (and its own WebAssembly, for removing backgrounds), and can send data only to Open-Meteo and the account server it was built for.
- The app asks the browser to keep its storage (`navigator.storage.persist()`). Browsers can still clear it: when you clear site data, sometimes on low disk space, or (Safari) after a period without use. To keep your data safe, use **Profile → Your data → Export backup**. It writes one JSON file with the photos embedded. **Import backup** replaces what is in the browser with the contents of that file.
- Selfies used to sample your skin tone stay in memory only until you pick your tone. They are never stored or sent anywhere.
- **Signed out, the only network calls go to Open-Meteo** (open-meteo.com), for the forecasts (today and trips) and the city search:
  - with your location rounded to 2 decimal places (about 1 km), or
  - with the city name you typed.

  The one exception: in a build with accounts, opening the account screen asks the Supabase project whether Google sign-in is switched on. That request contains no wardrobe or profile data.

  The service worker caches only the app's own files, never weather responses.

## Install to the home screen

- **Android (Chrome):** open the site, then tap **Install** on the Today or Profile screen, or the menu (⋮) → **Add to Home screen** / **Install app**. The app then opens full screen and works offline. Weather still needs a connection.
- **iPhone / iPad (Safari):** open the site in Safari, tap **Share** → **Add to Home Screen**. You must use Safari, because other iOS browsers cannot install web apps on older iOS versions.

## Parity with the Android app

The outfit engine (`src/engine/`) and the colour extraction (`src/image/`) are line-by-line ports of the Kotlin code. Kotlin `Float` arithmetic is reproduced with `Math.fround`, and `kotlin.random.Random(42)` is reproduced exactly, so the k-means seeding is the same. The parity proof is part of `npm test`:

- `test/golden/kotlin-sample-output.txt` is the stdout of the Android `SampleOutputTest`, run with `gradlew testDebugUnitTest --tests "*SampleOutputTest*"`. `test/parity.test.ts` runs the same three scenarios and the 12 personal palettes and compares them: the same top-5 outfits in the same order, totals within ±1, components within ±0.01, identical reason sentences, the same gap titles and reasons, and identical palettes.
- `test/golden/kotlin-extraction.json` contains the output of the compiled Kotlin `GarmentColorAnalysis` on the 8 QA photos and 43 synthetic images. The harness is `scripts/kotlin-golden/KotlinExtractionGolden.java`, run against the Android build output. The synthetic pixels come from `DUMP_DIR=… npx vitest run test/dump-synthetic.test.ts`. `test/extraction.test.ts` requires the same colours and proportions (to 5 decimals), and also ports the Kotlin colour and skin-tone unit tests.

Suggestion texts must match exactly, including the order in which tied garments are named.

## Known limitations

- **Colour detection still makes mistakes on real photos.** The unit tests use synthetic images. In a separate check of 48 real garment photos, the main colour was in the right colour family for 30 and in the right or a neighbouring one for 38 (about 79%). Photos with mixed lighting, shadows and busy backgrounds will sometimes pick a wrong or extra colour.
- **The background colour can still win sometimes.** Several objects on a plain floor (a pair of shoes, an off-centre bag) are handled, and so is a garment the same colour as its background. Two cases can still go wrong:
  - a busy or patterned background (rug, cluttered bed);
  - a large off-centre print on a garment that fills the photo.

  If a colour is wrong, tap it to remove it, or use **Pick from photo** and tap the garment.
- **The browser downscales photos differently from Android.** The web resizes with canvas before analysis, so on the same photo a colour can differ by a shade from the Android app, although the extraction algorithm itself is identical. The 8 QA photos give the same colour names.
- **Material is guessed only from the item's name** (e.g. "suede" or "canvas" marks shoes as not water-resistant).
- **Location was only tested with a mocked browser location and a real city search (London).** Real GPS/network location on a phone was not tested. Browsers only allow location on HTTPS (GitHub Pages is HTTPS) or localhost.
- **Browser storage can be evicted.** See *Data and privacy*. Private/incognito windows lose everything when closed.
- **iOS quirks (from WebKit's documented behaviour, not tested on a real device):**
  - Web apps added to the home screen get their own storage, separate from Safari. Data entered in Safari does not appear in the installed app (use export/import).
  - Safari may delete site data after 7 days without use unless the app is installed to the home screen.
  - `capture="environment"` opens the camera directly on iOS. In some installed-app versions the camera sheet asks to choose between camera and library first.
  - A selfie with `capture="user"` may still open the rear camera on some devices.
- Tested with Playwright at 360 px wide, light and dark, on the engines of Chrome (Pixel 5 emulation), Safari (iPhone 13 emulation) and Firefox. It was not tested on real phones.
