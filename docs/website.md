# The website

Threadbear's browser client (`web/`, Vite + React), hosted on your Convex deployment via `@convex-dev/static-hosting` (`convex/http.ts`). Thread links resolve at `<site>/t/<threadId>` and public shared threads at `<site>/s/<slug>`.

The website is strictly a client of `convex/phone.ts` (browser tokens in `localStorage`, issued via one-use `#code=` pairing codes — never `#token=` in URLs). Keep inbox section rules (`web/src/sections.ts`) in sync with Desktop and iOS.

## Working on it

```sh
VITE_CONVEX_URL=https://<your-deployment>.convex.cloud npm run web:dev
npm run web:sign-in -- --local          # Vite on localhost:5181, dev data
```

Other sign-in helpers (require Convex team login; never print token/code):
```sh
npm run web:sign-in                     # default browser, prod, 90 days
npm run web:sign-in -- --qr             # QR code for another device
npm run web:sign-in -- --dev            # dev deployment site
npx convex run tokens:revoke '{"name":"web-mac"}' --prod
```

- **Dev data:** dev deployments have no threads unless a dev runner mirrors to them. To test against real data, point `VITE_CONVEX_URL` at prod with a short-lived token (`--name web-test --days 1`, revoke afterwards).
- **Localhost limitation (design reviews):** mark cut-out uploads post to `/phone/upload` on `.convex.site` (same-origin on the hosted site, no CORS from `localhost`), so sending marks fails from Vite dev. Use `web/review-fixture.html` (dev-only; `?fail=1`, `?answered=1`, `?id=`, payload in `window.__reviewSent`) to test the comparison board locally.

## Building & deploying

- Production deploys normally run automatically via `runner/scripts/deploy-backend.mjs` when `web/` or `convex/` changes.
- Manual full deploy: `npm run web:deploy` (runs `convex deploy` + static-hosting upload; interactive prompt — from an agent, wrap in a PTY: `(sleep 40; printf 'y\r') | script -q /dev/null npm run web:deploy`).
- Site-only upload:
  ```sh
  npx static-hosting upload --build --build-command 'npm run web:build' --dist web/dist --prod
  ```
- **Traps:**
  - Plain `npm run web:build` refuses to run without `VITE_CONVEX_URL` (the static-hosting CLI supplies it).
  - Thread worktrees don't have gitignored `.env.local`, causing `"Could not reach component staticHosting"` — copy `.env.local` from the main checkout for the upload and remove it afterwards.

## Hosted HTML artifacts (`scripts/artifact.mjs`)

Opening a local HTML preview in Desktop uploads it automatically as **Private** (UTF-8, ≤ 10 MB, rendered in a sealed opaque sandbox at `/a/<slug>`; visitors can request access via API 129). To manage published pages manually from repo root (uses `.env.local`):

```sh
node scripts/artifact.mjs publish trip.html "Trip plan"
node scripts/artifact.mjs update <slug> trip.html "Trip plan"
node scripts/artifact.mjs unpublish <slug>
```

- **Self-hosted trap for pages with `<script id="threadbear-tables">`:** visitor write rate limits (`convex/components/artifactData/`) key on `X-Forwarded-For`. Convex Cloud sets this header at the edge; self-hosted deployments must sit behind a reverse proxy that overwrites `X-Forwarded-For`, otherwise clients can spoof it (or if absent, all visitors share one quota).
- Browser sandbox enforcement (`convex/artifactPage.ts`, WebRTC/nested-iframe/COOP guards) is tested across Chromium/WebKit/Firefox by `runner/test/unit/artifact-sandbox-browser.test.ts`.

## Custom domain

1. In Convex dashboard **Settings > Custom Domains**, add your domain with **HTTP Actions** as destination, configure DNS CNAME + verification TXT, and verify HTTPS.
2. Override `CONVEX_SITE_URL` in deployment settings and set `sync.site` in each runner's `runner.json` to `https://<your-domain>` (re-read at runner startup; also used by `npm run web:sign-in` and `phone:me.site`).
3. **Keep `sync.url` and phone API URLs on `.convex.cloud`:** a custom HTTP Actions domain does not serve the sync API. Keep the default `.convex.site` / `.convex.cloud` domains enabled so existing links and pairings keep working.
4. `deploy-backend.mjs` automatically rebuilds the website with `VITE_CONVEX_SITE_URL` when `sync.site` changes (adds the domain to the image policy). For manual builds, export `VITE_CONVEX_SITE_URL` explicitly. URLs must be HTTPS (or loopback HTTP) with no userinfo, query, fragment, whitespace, commas, or semicolons. Because the custom domain is a new origin, sign in again on it.

## Open gaps

- Approving a new browser sign-in from the iPhone app without a Mac nearby (currently requires Mac or `npm run web:sign-in -- --qr`).
- Sharing a thread from an agent tool (Mac, iPhone, Android, and Web UI all support sharing via menu/button).
