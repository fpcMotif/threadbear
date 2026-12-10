# Self-hosting Threadbear's backend

Convex Cloud is the recommended default: it stays online while your Mac sleeps, supports phone push notifications, and needs nothing extra installed. Self-hosting runs Convex's open-source backend in Docker on your Mac instead, with these tradeoffs:

- **No push relay notifications** (`PUSH_RELAY=off` is set automatically; the relay only verifies Convex Cloud hosts). Android F-Droid builds using UnifiedPush still work without the relay.
- **Offline when your Mac sleeps or Docker stops.**
- **Reachability depends on mode:** tailnet-only by default (phone needs Tailscale), loopback-only with `--local` (no phone or second Mac), or your own HTTPS reverse proxy with `--url` / `--site-url`.

## Modes & setup commands

### 1. Tailnet (default self-hosted)

Requires Docker Desktop or OrbStack (start at login) and Tailscale logged in with MagicDNS and HTTPS certificates enabled:

```sh
./threadbear setup --self-hosted --yes
```

If macOS prompts whether Terminal can "access data from other apps", **Don't Allow** is fine. Re-running `./threadbear setup` later remembers self-hosted mode from `secrets/convex-self-hosted.env` and `runner.json`'s `sync.url`. Setup refuses to switch an existing Convex Cloud install in place.

### 2. On this Mac only (`--local`)

No Tailscale required; everything binds strictly to `127.0.0.1`:

```sh
./threadbear setup --self-hosted --local --yes
```

- Website opens locally at `http://127.0.0.1:13211` (plain HTTP on loopback is a secure context).
- Phone pairing (`devices.pair`), second Macs (`tb runner add`), and remote share links are disabled (`tb status` shows "On this Mac only").
- Re-running plain `./threadbear setup --self-hosted` keeps `--local` so you cannot accidentally expose it on a work tailnet.

### 3. At your own HTTPS address (`--url` & `--site-url`)

Use your own proxy (Caddy, nginx, cloudflared, VPN) forwarding `--url` to `127.0.0.1:13210` (API + WebSockets) and `--site-url` to `127.0.0.1:13211` (website + share links). Both must be HTTPS with no path; the dashboard stays on `http://127.0.0.1:16791`:

```sh
./threadbear setup --self-hosted --yes \
  --url https://threadbear.example.com \
  --site-url https://threadbear-site.example.com
```

**Proxy requirements:**
- Must forward WebSocket upgrades on `--url`. Caddy does this automatically:
  ```caddy
  threadbear.example.com {
    reverse_proxy 127.0.0.1:13210
  }
  threadbear-site.example.com {
    reverse_proxy 127.0.0.1:13211
  }
  ```
  nginx needs `proxy_http_version 1.1` plus `Upgrade` and `Connection` headers for `--url`.
- `--url` must also be reachable **from inside the Docker container** (the static-hosting component fetches stored site files through `CONVEX_CLOUD_ORIGIN`).
- Setup verifies `/version`, WebSocket `/sync`, `--site-url`, and container reachability before altering running containers.
- If using hosted HTML artifacts with visitor-writable tables (`docs/website.md`), configure your proxy to overwrite `X-Forwarded-For`.

### Switching between self-hosted modes

Run `./threadbear setup --self-hosted` with `--local`, `--tailnet`, or `--url ... --site-url ...`. Containers are recreated on the same `threadbear-convex-data` volume (data and admin key stay intact) and the website is rebuilt. Paired phones must re-pair after an address change.

- **Moving off `--tailnet`:** setup removes this backend's `tailscale serve` ports (`3210`, `3211`, `6791`) and refuses to finish if Tailscale is stopped and cannot clear them.
- **Moving off `--url`:** remove your proxy rules first. Setup records every `--url` address in `self-hosted-own-addresses.json` and stops if any old address still proxies `/version` to the backend. Once your proxy rules are permanently gone, delete `self-hosted-own-addresses.json` so setup stops checking them.

## What setup creates

| Artifact | Purpose |
|---|---|
| `threadbear-convex` & `threadbear-convex-dashboard` | Digest-pinned (`@sha256:...`) `ghcr.io/convex/*` containers (`scripts/self-hosted-plan.mjs`). |
| `threadbear-convex-data` | Docker volume holding SQLite DB, stored files, and `/convex/data/credentials` (instance secret). |
| `127.0.0.1:13210`, `13211`, `16791` | Loopback API, site, and dashboard ports (avoids `3210`, used by `npx convex dev`). |
| `tailscale serve` `3210`, `3211`, `6791` | Tailnet HTTPS proxies (`https://<mac>.<tailnet>.ts.net`, leaves port 443 free; omitted for `--local`/`--url`). |
| `secrets/convex-self-hosted.env` | `CONVEX_SELF_HOSTED_URL` and `CONVEX_SELF_HOSTED_ADMIN_KEY` (sourceable by shell). |
| `runner.json` `sync.url`, `sync.site` | Active API and website origins. |
| Backend env vars | `RUNNER_KEY` and `PUSH_RELAY=off`. |

**Traps:**
- Never pass `--prod` to Convex CLI commands against a self-hosted backend (`convex-admin.ts` omits it automatically).
- All admin keys derive from the volume's instance secret and cannot be individually listed or revoked. Rotating a leaked admin key requires generating a new instance secret.
- Joining a second Mac works identically to Cloud (except under `--local`): run `setup --existing` on the second Mac, then `tb runner add <name> --ssh <host>` on the main Mac.

## Recovery, backup, upgrades & teardown

- **Won't start after Docker crash:** re-run `./threadbear setup` (no flags). It restarts or recreates containers against the existing `threadbear-convex-data` volume without losing data.
- **Backup:** source `secrets/convex-self-hosted.env` and run `npx convex export` (everything lives in `threadbear-convex-data`).
- **Upgrading Threadbear:** automatic — the main Mac's runner runs `runner/scripts/deploy-backend.mjs` (including stepping-stone schema migrations) on each release. Manual backend deploy: `node runner/scripts/deploy-backend.mjs`.
- **Upgrading the Convex Docker image:** images are pinned by manifest digest in `scripts/self-hosted-plan.mjs` (see comment above `BACKEND_IMAGE`). Check Convex's `self-hosted/advanced/upgrading.md` in case an export/import is needed, bump the digests, and re-run `./threadbear setup`.
- **Teardown:**
  ```sh
  docker rm -f threadbear-convex threadbear-convex-dashboard
  docker volume rm threadbear-convex-data       # deletes mirrored data
  tailscale serve --https=3210 off              # tailnet mode only (repeat for 3211, 6791)
  ```
  Then remove your proxy rules (if `--url`), delete `secrets/convex-self-hosted.env`, and remove `sync.url` / `sync.site` from `runner.json`.

*(For re-recording the site's install walkthrough video on Tinker Desk, see `scripts/record-self-hosted-install.sh` and `scripts/remove-self-hosted-install.sh --yes`.)*
