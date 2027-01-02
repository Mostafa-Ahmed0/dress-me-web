# Roadmap

What is being worked on, in order. Each item goes through a branch, tests first, all checks green, then `main`.

## Done

- **Week plan** (My week): varied outfits for 7 days, choices stay, weather first.
- **Pictures without background**, on the device: U²-Net small (Apache-2.0) on ONNX Runtime Web (MIT). The better known
  `@imgly/background-removal` is AGPL and was not used. Gaps in the garment (between trouser legs) are cleaned by
  colour. The photo is always kept. Tried on 80 real photos of clothes on beds, floors and hangers (clothing-dataset-small, CC0;
  not in this repository): the model looks twice, the second time in a mirror, and where it is not sure the photo stays;
  hanger hooks, floor cracks and specks are left out (`tidy`).
- **Taste** (thumbs, swipe round) and **What if I bought…**
- **Trip packing modes:** pack light (as on Android) or fresh tops, an occasion, and a packing list to share.
- **Safari and Firefox engines** are tested on GitHub before every deployment. This found that adding clothes failed
  on Safari's engine (photos could not be stored); fixed.
- **Change the photo** of an item without losing its history (other devices fetch the new one), and **log earlier days**
  in the wear history.
- **In the wash:** clothes that are away are not suggested; the week plan expects them back from the day after tomorrow. An outfit the user chose for today or tomorrow stays, marked as in the wash (`keptFor` in `src/ui/week.ts`); before, My week put its own in its place for good. "Show another" on such a day can be undone, and a day with a name keeps it.
  A run of 1,600 random taps in the same round found no crash.
- **Review of the fast work:** an update no longer waits forever for another open tab, a photo over the server's 3 MB
  limit is made smaller instead of stopping every sync, and removing the wardrobe also removes the last weather place.
- **Own outfits:** picked by hand with a live score, named and editable.
- **Redesign** with the mobile-app-ui-design skill (`.claude/skills`): outfits first on Today, swiped sideways; Plan and
  Ideas tabs. Its colours and type were replaced by Quiet Gallery (below).
- **Movement** (`src/ui/motion.ts`): the background takes the colour of the outfit in view, a photo grows into its
  item page, sheets are dragged closed, shapes instead of spinners, and going back returns to the same place. Off with
  reduced motion; browsers without view transitions simply switch.
- **Big wardrobes:** checked with 150 pieces on a slowed-down browser (every main screen in under half a second). Picking pieces
  by hand (own outfit, earlier days) has a search and parts to choose from, from 13 pieces on.
- **Adding clothes with less scrolling:** the kind of garment is asked right under the photo, so on a small phone the photo, kind and
  Save are on one screen. Photos that would not open are counted at the end.
- **The next morning:** an app left open overnight shows the new day on every screen, and weather set by hand ends with its
  day (unless no place is known).
- **Keeping it safe:** ten pieces that exist only on one device bring up a reminder to save a backup (or sync); the app offers
  to install itself where the browser allows it, and explains it on iPhones (`src/ui/keep.ts`).
- **Share an outfit** as one picture (`src/ui/collage.ts`), drawn on the device: pieces, colours and names, no score or place.
- **Quiet Gallery**, the redesign the user chose from three mockups (rules at the top of `src/styles.css`): the clothes are the design.
  One outfit fills Today, its pieces laid out as on a bed (`src/ui/lay.ts`), with one button; the reasons, score, saving and
  sharing are behind its name. The wardrobe is a wall of pictures. Black, white and grey, glass only for what floats. Backgrounds
  are removed by themselves after adding (`src/ui/clear.ts`). The design before it is kept in the branch `backup/before-apple-redesign`.
- **Rough use of the new design:** 1,600 random taps found no crash. Removing backgrounds goes on after the app was closed halfway
  (a photo that ended the app twice is left alone; closing it does not count, `notWhenLeft`), and Today fits a phone held sideways.
- **Android app** (`android/`): the published web app, full screen, with the phone's camera, gallery, location, downloads and share menu
  (`src/ui/phone.ts`). Web updates reach it by themselves. GitHub builds it and uses it on an emulator (`android/test/run.mjs`).
  The page goes on under the bar one swipes to go home (version 1.1; Chrome does not offer that to installed web apps yet). Google sign-in opens in a
  browser window inside the app and closes by itself (version 1.2, `signIn` in `Phone.java`; reported by the user: 1.1 ended in the web app).
  Since 1.3 the app sees to that itself, because an old copy of the page may still ask for the browser; the page looks for a new version on every return
  to it (`updateOnReturn`), and Profile shows the app's version. Links in emails open in the browser, so a new password is chosen there. The signing key is not in the repository.
- **A picture shared from another app** (`src/ui/arrive.ts`), such as a shop's from the browser: yours already, or for the wish list; several go to sorting.
  The installed web app takes it in the service worker (`public/share-target.js`), the Android app from version 1.4 on (`takeIn` in `MainActivity.java`). Not on iPhones.
- **Many photos at once** (`src/ui/batch.ts`, `src/ui/screens/AddMany.tsx`): choose any number, tap all of one kind in a grid, say what they are, save
  the lot. They wait in the browser's storage until sorted, also after the app was closed.
  A photo that is there already is left out.

- **Adding asks one question a screen** (`src/ui/screens/AddSteps.tsx`; asked for by the user): what, which kind, colours, pattern, warmth, seasons, dressiness and name.
  A tap answers and goes on, Back leads to the question before, and from the colours on one may save at once. Changing a piece later still shows everything on one page.
  Many photos at once are sorted with the first two of these questions.

- **Signing in with Google** goes back to where it began (`src/sync/wayBack.ts`), so Back no longer leads into Google's pages (reported by the user).

- **Clothes that come from the account** lose their backgrounds by themselves too, on each device.
- **Shop-style pictures** (`src/ui/shop.ts`, `supabase/functions/shop-photo`): an image model redraws a piece as in an online
  shop, for those who switch it on. Only the cut-out is sent. Tried on ten sample photos: nine came out well; the service
  refuses some brand logos, and such pieces keep their own picture. Where the cut-out is not certain the model gets the photo
  (after showing it and asking): a striped pullover whose sleeves were cut off came out whole. Each device makes its own; sharing them is a later step.
- **Price and cost per wear** (`src/ui/worth.ts`): optional, on the item page, not asked while adding; "Best value" in the wear
  history. Syncs; devices that do not know prices do not lose them.
- **Everyday names** for pieces without one: "Navy jumper", not "Jumper / pullover / sweater".
- **More kinds to choose from** (`SPECIALS` in `src/engine/model.ts`): joggers, cropped trousers, dungarees, waistcoat, fleece, gilet, tie, sunglasses, jewellery and watch. Missing kinds are a complaint in reviews of other apps, and were one of the user's. Each counts as the nearest category for the engine and for Android (an optional `kind` beside it), but has its own name, warmth and dressiness. Joggers with a shirt or dress shoes, a waistcoat without a shirt, dungarees with a blazer or dress shoes, a tie without a shirt, and cropped trousers below 15 °C lose their place (`mismatch` in `src/engine/clash.ts`). For a formal occasion the tie that suits best is added to a shirt (`withTie` in `src/engine/search.ts`).
- **My week** shows what was worn today in place of what it had planned, and plans the other days around it.
- **Colours of shop pictures:** only a piece of one colour has it named to the model; with several it paints what it is told, not what it sees.
- **Wish list** (`#/wishes`, `wanted` on an item): kept out of `data.items`, so out of every number and suggestion, with the good new outfits each would make.
- **Hundreds of pieces:** a photo is opened just before it comes into view (`useNear`); 400 pieces on a processor slowed 4 times: 2.5 s before, 0.5 s now.
- **Without weather** the time of year counts (`season.ts`): told from the clock change, so also right in Australia, and not guessed in the tropics.
- **Shop pictures on every device** of an account: kept beside the photo as `<item>.shop`, told by `shopAt` (see `supabase/SYNC_FORMAT.md`).
- **How much is worn** in the last 90 days, by kind and colour, in Wear history (`used.ts`).
- **Cut-out pieces are finished** (`src/image/finish.ts`): hanging straight, in even light, with softer folds. Only the brightness of their own pixels changes, so nothing can be made up; the user found that the image model changes colours and stitching. Tried on 40 real photos: of 39 cut out, every print, seam and button stayed. Under a third of a second more each.
- **Swiping sideways changes the tab** (`src/ui/swipe.ts`; asked for by the user): the screen and the mark in the bar follow the finger. Rows that scroll sideways keep the finger, and on Today the outfits come first; past the last one it is the next tab.
- **Morning reminder** in the Android app from version 1.5 on (`Morning.java`, `src/ui/morning.ts`; reviews praise a daily nudge): a notification at a chosen time names the outfit planned for the day, and a tap opens Today. Off until switched on in the profile, quiet on days already logged, and kept on the phone. Browsers would need a server that sends it.
- **Worn is counted in days** (`wearStats`): trousers kept on while the top was changed, or a piece logged by itself and in an outfit, counted twice that day and looked cheaper per wear than they were.
- **A logged outfit can be corrected and saved** in Wear history (`changeWear`); before, one had to remove and log it again.
- **It guesses what is on a photo** (`src/image/kind.ts`, `src/ui/looks.ts`): "Looks like a T-shirt" when adding one; with many, a label on each, "Sort 9 photos for me" and
  "Shoes (4)" to select those alike. On the device, from an inner layer of the background model, so 19 KB more and no second model. Weights fitted to "Clothing dataset small" (CC0):
  87 % right on its test photos, 97 % where it is sure. It only offers; the user decides.
- **Winter and summer clothes together**, such as a down jacket with shorts, lose their place in the order (`src/engine/clash.ts`); scores are unchanged.
- **A trip packed light** wears no top or dress on a third day if anything else will do (`PACK` in `src/engine/trip.ts`; the web only, Android may repeat one outfit every day).
- **The whole wardrobe gets its turn** (`pool` in `src/ui/rank.ts`, `rested` in `src/ui/wear.ts`): wearing the first suggestion every day for six weeks gave two to six
  different outfits, even from 150 pieces. Clothes now rest for up to two weeks, and a second search goes without those worn lately: 17 outfits from 15 pieces, for under 3 points of score a day.
  The clothes of a day cost extra for a week (`repeatPenalty`), or a small wardrobe had one outfit six days running (found by using the app for seven days with real photos).
- **Wear today** on the page of a piece logs it by itself, without an outfit (Indyx users miss that).
- **Before buying**, a wish says what the wardrobe has already that is much like it: same kind, pattern and nearly the same colour (`src/ui/like.ts`).
- **Safari ran out of memory:** its engine keeps the pictures of every view transition, over 100 MB a screen, until it ends the page. There the next screen now moves in by itself
  (`moveIn` in `src/ui/motion.ts`). This was the "freeze" of the Safari tests on GitHub. Chrome gives the memory back.
- **The background model rests:** its worker ends half a minute after the last photo, which gives back 250 MB (`src/image/cutoutClient.ts`).
- **The week on the Plan tab** shows today's worn outfit too, and the pieces that tell the days apart instead of the coat they share (`atAGlance` in `src/ui/week.ts`).
- **Choose myself** in My week puts an own or saved outfit on a day; planning again leaves it. These choices and the weekday occasions sync with the profile (`src/data/week.ts`); what the app planned by itself stays on each device. Backups hold them too (`week`).
- **Saved outfits** are a gallery, two in a row; a tap opens one with its score and buttons (twelve of them were eight screens long).
- **When the forecast turns**, My week plans only the days it no longer suits again, with one button at the top.
- **A note on a piece** (`src/ui/note.ts`): brand, size, a link to the shop or own words; the search finds them (asked for in Whering's reviews). Syncs; devices that do not know notes do not lose them.
- **Several pieces at once** in the wardrobe: hold one, or "Select several" in the menu, then the wash, favourites, delete, or seasons, dressiness and warmth for all of them.
- **Put away** (`stored` on an item): clothes in storage, lent or no longer worn keep their history and saved outfits but are not counted or suggested. On the page of a piece,
  or for several under "Change". `data.items` is what is in use, `data.owned` also what is put away. Before, the only way was to delete them and lose what was worn.
- **The filter in use stays in sight** (`FilterRow`), also after coming back; a search lists what is put away last.
- **What's missing says what it is worth:** each suggestion counts the good outfits it would add, instead of "Medium priority" on all of them.
- **Shorts and sandals on cool days** lose their place below 20 °C, more with each degree (`src/engine/clash.ts`; scores unchanged): at 16 to 18 °C every second day had bare legs,
  because a hoodie made up for them in the score. In My week, winter coats over shorts do too now, as on Today and on trips.
- **The occasion comes before variety** (`outOfPlace` in `src/engine/clash.ts`): with Formal chosen, a T-shirt with shorts or a hoodie with jeans came first once the better clothes had been worn.
- **"Wear this" says what it is for** the first three times (asked by the user).
- **After adding, home** (`src/ui/screens/JustAdded.tsx`; asked for by the user): Today says what was added, how its picture is doing, and offers its outfits. Before, the page of the piece opened.
- **Shop pictures by themselves** for every piece added while signed in (asked for by the user, who could not find the switch); off in the profile. Older pieces follow if asked.
  What cannot be cut out is asked about on Today, once or for good (`toAsk`, `allowWhole` in `src/ui/shop.ts`); before, nothing happened and nobody said why.
- **A new piece goes first:** its background and shop picture no longer wait for the photos of the whole account on a new device (over a minute, found by trying it with the real service).
- **Pictures go on by themselves** after a failure: one piece that keeps failing no longer holds up all others, and a lost connection no longer stops everything until the app is restarted (`drawOnReturn` in `src/ui/shop.ts`, `clearOnReturn` in `src/ui/clear.ts`).
- **Deleting offers "Put it away" too**, on the item page and for several: what is only no longer worn keeps its history.
- **"What if I bought…" in plain words:** "+2, score 87" instead of "+2 ø 87".
- **A shop picture is made once:** two devices or two windows of one account no longer both draw the same new piece (`addedHere`, `inTurn` in `src/ui/shop.ts`); the device it came from goes first, the others step in after an hour.
- **A jumper or hoodie is a top too** (`wornAlone` in `src/engine/model.ts`): jumper, jeans and trainers were "missing a top", and who owns five jumpers and one T-shirt got that T-shirt every day.
  Web only, behind `jumperAlone` in the search; what the Android app suggests is scored as before (parity tests). A cardigan or blazer still needs something under it.
- **What is missing for a first outfit** is named from what there is ("Add a bottom, for example jeans or a skirt."), not always as the whole list (`stillNeeded`).
- **New trousers start as smart casual** (`usualFormality`), not as part of a suit: with a T-shirt and trainers they were "much more casual" than each other. Those one has keep what they say.
- **Many photos, one by one:** a button goes through the unsorted ones, each large above the question, and the next comes by itself: 11 taps for six pieces instead of 24.
- **Shop pictures for the clothes from before** are offered once on Today (`OlderOnes` in `src/ui/screens/JustAdded.tsx`), also for those still on their photo; the button in the profile, which counted only cut-out ones, was hard to find.
- **Quicker suggestions:** choosing outfits that differ compared the same pairs over and over (`Diversity.select`), almost nine tenths of the time of a trip plan. Same outfits, a week's trip in under 0.8 s instead of up to 5 s on the test machine, Today's in about 30 ms instead of 160.
- **Same in another colour** on the page of a piece (`#/add/like/<id>`, `Draft.like`): who owns a T-shirt in three colours answers the questions once; only the photo is new, and price and note come along.
- **One question, one device:** what cannot be cut out is asked about only where it was added (`isFromHere`); every device of the account asked the same.
- **A planned trip stays** (`src/data/trip.ts`) until its last day is over, with what is ticked off; before, leaving the screen lost both. Plan names it, and once it has begun the outfits come before the packing list and today's can be logged as worn.
- **On a trip** (`tripNow`, `inBag`, `placeNow` in `src/data/trip.ts`) Today has the weather of the place, suggests only what was packed, and shows that day's outfit from the trip; "I'm not there" puts that day back to home. Before, it suggested what hung in the wardrobe at home.
- **My week knows the trip** (`outfitThere`): the days there have the outfits packed for them and the weather of the place; only the days at home are planned.
- **The trip on every device** of an account, ticks included, and in the backup: in the profile as `trip`, with a time of its own so that the newest change of it wins (`applyTrip`). No migration.
- **Another outfit for a day of the trip** (`another` in `src/engine/trip.ts`), which prefers what is packed already, or one chosen by hand; the packing list follows. Once under way, only from the bag.
- **The trip follows the forecast** (`withForecast`, `turnedDays`): opening it fetches the weather again, and the days it no longer suits are planned again with one button. Planning again while away stays with the bag. Found by walking through a whole trip.
- **Large text** of the phone settings (checked at one and a half times): the names of the screens are no longer cut, in the bar below and in the heading. The suitcase icon looked like a dustbin and is drawn anew.
- **Messages stay clear of the top buttons:** "Saved. Undo" slid in over Back, Sort and the others for some seconds, and a tap begun just before was lost. It now comes below them, and only its button takes taps. Found by the Safari job, which failed on it now and then.
- **A full device** is named as such (`isFull`, `DEVICE_FULL` in `src/data/db.ts`) when adding, changing a photo, cutting out or syncing; before, it said "try again", "couldn't open that photo" or "no connection". No shop picture is asked for that could not be kept (`checkRoom`): each cost one of the day's.
- **A day further ahead** (`#/day`, `src/ui/screens/Day.tsx`): an outfit for a wedding or an interview in some weeks, with a name, from suggestions that go by the time of year then, or chosen by hand. It is listed on the Plan tab until it is over, and My week and Today take it over with its name when it is near. Kept with the week's own choices (`names` in `src/data/week.ts`), so it syncs and is in the backup.
- **The time of year is told from the place of the user** and only without one from the phone's clock change (`seasonAt`): where clocks never change (Japan, China, Turkey), a day planned in January began with shorts.
- **"What if I bought…" knows every kind** that can be added, such as joggers or a gilet, and neither it nor the wish list counts outfits in which something is out of place, like joggers with dress shoes (`whatif.ts`). Where a piece adds nothing, it says what is missing, or that nothing goes with it (`whyNone`).
- **Getting the clothes back on a new phone** (data lost after a reinstall is a common complaint in reviews of other apps): the first screen has "I already have a wardrobe", with signing in and choosing a backup file, and after a restore the backgrounds go by themselves, as after signing in (`src/ui/restore.ts`).
- **Ties and belts got the colour of the floor.** They are so narrow that most of the photo is floor. The form now shows the colours of the piece itself as soon as the app has looked at the photo (`src/image/truer.ts`), and a piece saved before that is put right once its background is gone, unless the user chose the colours (`src/ui/colours.ts`). Pieces from before are put right in the same way, once (`rightOlder`). On 40 photos of other clothes nothing changes.
- **A tie "went with" a T-shirt and shorts.** To match one piece, outfits in which something is worn with what it is not worn with are left out as long as there are others (`together` in `src/engine/clash.ts`), for ties, joggers, waistcoats and dungarees alike; "Goes with" also minds the weather.
- **"Formal" began with the hoodie worn today.** What is worn today stays in front only where it suits the occasion (`wornFirst`).
- **Two pieces of one kind in an outfit** (jeans and then shorts logged for today, or a saved one in which a piece was called something else later) stopped the whole Plan tab from opening, found by random taps. They are shown as they are (`makeOutfit`); picking an outfit for a day swaps trousers for trousers.
- **Copy a look** (`#/look`, `src/ui/copyLook.ts`) on the Ideas tab and for a picture shared from another app: tap the clothes on a picture of someone's outfit, and the nearest own pieces are put together. Where the clothes lie apart on the picture, it finds them by itself, one after the other (`findParts`), leaving what it is not sure of to be tapped; tried on real photos, all it filled in was right. On the device, the picture is not kept. Cladwell's users save looks from Pinterest for this.
- **Several pieces on one photo** become an item each (`piecesOn` in `src/image/cutout.ts`, `split` in the cut-out worker): laid next to each other on the bed, one photo instead of four. The background model finds them on the device; a pair of shoes stays one. Offered by itself when it sees several. Of 40 photos of single pieces none was split; of 60 pieces on 16 put-together photos, some tight, slanting or on a dark floor, 59 came out on their own (once a striped jumper and a dress stayed together, and one jumper lost its collar). What stands out most is covered for a second look, which finds what it hid. Adding clothes one by one is what reviews of every wardrobe app complain about. While it looks, the photo stays on the screen, and Back or Cancel ends it.
- **The hook of a hanger** above a collar is taken out of the cut-out (`unhook` in `src/image/cutout.ts`) where it has another colour than the garment; straps, loops, handles and chains stay. On 40 real photos it went from the two shirts it was clear on, and nothing else changed. Still there: the hanger inside the collar, clips on waistbands, and a white hook on a light shirt.
- **Touch up** on the page of a piece (`src/ui/screens/TouchUp.tsx`, `src/image/touchup.ts`): a finger wipes off what the app could not tell from the garment, such as clips and hangers; two fingers zoom in. Kept and shared with the other devices as a shop picture is (`keepTouchedUp`), so it is never drawn over.
- **What is missing comes back** (`Missing` in `src/ui/screens/TouchUp.tsx`, `bringBack` in `src/image/touchup.ts`): rub roughly along a sleeve the app cut off, and it takes it from the photo up to its edges, by the changes of colour. For the pieces it cannot cut out by itself (one of 40 photos, a striped jumper on a light table: two strokes gave it both sleeves); before, they kept their background or needed the image model. The home page offers it for a new piece that could not be cut out (`notCut` in `src/ui/shop.ts`), also without an account; before, it only offered the image model.
- **Backups hold the pictures too** (`exportBackup`), not only the photos: what was touched up by hand was lost when a backup was restored, and shop pictures were drawn again, at the cost of the day's. Older backups still work.
- **Undo for the picture of a piece** (`withWayBack` in `src/ui/clear.ts`): going back to the photo, or making the picture from it again, deleted for good what had been touched up by hand.
- **Another photo is shown before it replaces the old one**, with the choice to take its colours; before, a wrong tap in the gallery lost the old photo for good.
- **After a change to its picture, the page of a piece goes back up to it** (`showPicture` in `ItemDetail.tsx`): the buttons are at the other end, and one could not see what had happened. The tools for it stood 500 random strokes and 28 saves without an error.
- **The wardrobe by most or least worn** (`filterAndSort`): what is never worn comes first, to wear it again, put it away or part with it.
- **An edited outfit can stay beside the one it came from** ("Keep both" in `Build.tsx`): saving other pieces replaced the original, a complaint about Whering too. Taking an outfit out of the saved ones can be undone and keeps its name, also by tapping the bookmark again on Today or Match (`namesBefore` in `src/data/db.ts`).
- **Planning a day that is planned already** (`takenBy`, `firstFree` in `src/data/week.ts`) says what it replaces, and suggests the next free day; before, a second plan two weeks ahead silently took the place of the first.
- **New versions take over by themselves** (`updateWhenIdle` in `src/ui/reload.ts`): they were loaded but waited until the app had been closed completely, as the service worker was never told to go ahead. Now they come as soon as nothing is open, typed or being photographed; the old version keeps its files until then.
- **Saving the form of a piece changes only what was changed in it** (`Draft.onto`): opened while the background was still being removed, it put back the colours from before they were corrected, or undid what another device had changed.
- **A backup says when it is not whole** (`allArrived` in `src/sync/account.ts`): on a new phone the clothes come from the account little by little, and it said "Backup exported." with half of them. It waits for a sync in progress first. Long messages stay twice as long.
- **A photo that a piece has already** (`addedBefore`) is noticed when adding a single one too, and the piece can be opened; before, only adding many left it out.
- **The morning reminder minds the wash:** it went on naming an outfit of the app with a piece in the wash, where My week had another one. It names none then, and for an outfit the user chose it says what is in the wash (`daysToTell`).
- **A new picture shows at once** (`changeCutout`, `usePhotoUrl`): one that replaced another, such as a finished shop picture, stayed hidden until one left the screen and came back. Found by the test of touching up.

## Next

From reviews of Whering, Acloset, Indyx, Stylebook, Alta and Cladwell (January 2027). Praised there and missing here, or complained about there:

1. See an outfit on a figure of oneself (Alta's most praised feature): needs a decision, photos of a person would leave the device.

## Later, needs a decision or a device

- Test on real phones (camera, location, install to home screen), confirmation emails, Google sign-in.
- The free Supabase project pauses after 7 days without use; only a paid plan avoids that.
- The Android app shares the sync rules and may share bugs fixed here (see the git history of `src/sync`).

## Rules that stay

- Engine scores match the Android app (`npm test`, parity). Taste, wear log and planning only change the order.
- Database migrations are additive and go live before an app that needs them.
