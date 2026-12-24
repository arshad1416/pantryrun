# site/: pantryrun.app

The whole website for `pantryrun.app` and `www.pantryrun.app`: static files served by
the Cloudflare Worker `pantryrun-site`. `public/privacy.html` is served at `/privacy`,
and so on.

Merging a change here does not publish it. To publish:

```sh
cd site
npx wrangler deploy
```

A deploy replaces every file on the site with what is in `public/`. To go back, use
`npx wrangler rollback`.

## Things to know

- **Scripts must be files.** `public/_headers` blocks inline `<script>`, so put
  scripts in `public/assets/`.
- **`/invite?token=…` carries a family invite.** Don't log its query string. The page
  is `noindex` and passes the token only to the app.
- **`/.well-known/assetlinks.json`** lets Android open invite links straight in the
  app. The fingerprint is Play's app signing key (Play Console → App signing). If that
  key is ever changed, add the new fingerprint next to the old one.
- **Both hosts must serve `/.well-known/*` directly.** Phones don't follow redirects
  for it.
- **The privacy policy must match the app.** Check it whenever the app starts sending,
  storing or deleting something new. Sections 7 and 13 name who reads flyer photos and
  where the relay runs.

## Before the iPhone app launches

- Add `public/.well-known/apple-app-site-association` (no extension) from
  `GroceryApp/ios/apple-app-site-association`, with the real Apple Team ID.
- Add the App Store link to `public/invite.html` and drop "on Android for now".

## Check after publishing

```sh
for h in pantryrun.app www.pantryrun.app; do
  curl -sI "https://$h/.well-known/assetlinks.json" | grep -iE '^(HTTP/2|content-type)'
  for p in / /privacy /terms /support /invite; do
    curl -s -o /dev/null -w "%{http_code} $h$p\n" "https://$h$p"
  done
done
```

Then on an Android phone: `adb shell pm verify-app-links --re-verify com.shiftlogichq.pantryrun`
and `adb shell pm get-app-links com.shiftlogichq.pantryrun` (both hosts `verified`).
