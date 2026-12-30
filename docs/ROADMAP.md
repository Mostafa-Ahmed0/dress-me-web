# Roadmap

What is being worked on, in order. Each item goes through a branch, tests first, all checks green, then `main`.

## Doing now

1. **Week plan.** An outfit for each of the next 7 days from the forecast and the occasion set for each weekday.
   Varied, not packed light: pieces rest between days. Uses the wear log and thumbs. Choices stay put once made; any
   day can show another. Kept on this device (not synced).
2. **Found by using the app:** score reasons and rating buttons share the thumb icons; small garment pictures on
   tablets; overflow with 200 % text on a narrow phone.

## Next

3. **Cut-out garment pictures**, laid out big. Needs a way that runs in the browser, is free, has a fitting licence and
   keeps the original photo. If none is good enough, say so here and drop it.
4. **Trip packing modes:** fresh tops every day or pack light; an occasion for the trip.
5. **Firefox and Safari engines:** run the browser tests there if they can be installed.

## Later, needs a decision or a device

- Test on real phones (camera, location, install to home screen), confirmation emails, Google sign-in.
- The free Supabase project pauses after 7 days without use; only a paid plan avoids that.
- The Android app shares the sync rules and may share bugs fixed here (see the git history of `src/sync`).

## Rules that stay

- Engine scores match the Android app (`npm test`, parity). Taste, wear log and planning only change the order.
- Database migrations are additive and go live before an app that needs them.
