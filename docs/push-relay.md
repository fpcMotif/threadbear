# The push relay

The one shared service in Threadbear (`relay/`, its own Convex project). Apple only delivers APNs pushes to the App Store iOS app when signed with the publisher's team key (and Firebase only delivers to the GitHub-release Android app with its publisher's Firebase key), which cannot be put in every user's own Convex deployment. The relay holds those keys and forwards sealed notifications.

## Privacy contract

- **Sees:** device token, iOS sandbox/production flag or `platform: "android"`, random thread UUID, and ciphertext (`e`) sealed with a 32-byte AES-256-GCM key held only by the user's phone and their own Convex deployment. It **never** sees titles, bodies, or thread content.
- **Keeps:** one row per registered deployment (`installId`, key hash, created/last-seen timestamps, reported API version, deployment URL) plus daily aggregate counts and error reason tallies. **Never stores** device tokens, thread IDs, or per-notification logs.
- **Expiry:** installs unused for 90 days lose their key (`relay:expire`, re-registers automatically if used again); the keyless row is deleted one year later.
- **Opting out:** run `npx convex env set PUSH_RELAY off` on your own Convex deployment. Nothing contacts the relay (iOS/Android-github pushes stop; self-hosted deployments set this automatically).

## Transports & flows

- **Direct APNs (own Apple key):** deployments with `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, and `APNS_TOPIC` send straight to Apple and skip the relay (`PUSH_VIA=relay` forces the relay for testing).
- **iOS via relay (`/send`):** phone generates a 32-byte key in its App Group Keychain and registers it with its own Convex backend (`phone:registerDevice`). Backend seals `{title, body}` and posts to `/send`; relay sends Apple a stand-in alert ("A thread needs you") with `mutable-content` and `e`, which `ios/NotificationService` decrypts locally.
- **Android `github` flavour via relay (`/send`):** always goes through the relay even on deployments with an Apple key. Relay forwards a high-priority data-only FCM message (`{ threadId, e }`) using `FCM_SERVICE_ACCOUNT` / `FCM_SERVICE_ACCOUNT_2` (Mike's relay holds Keith's `platima/threadbear` project key first and `android-native/`'s `threadbear-android` key second, trying keys until settled without mis-dropping `SENDER_ID_MISMATCH`).
- **Android `fdroid` flavour (UnifiedPush, no relay):** backend sends RFC 8291 Web Push (`convex/webPush.ts`) signed with its own VAPID key (`phone:webPushKey`) straight to the phone's UnifiedPush distributor endpoint (public HTTPS only, pinned DNS lookup blocking private IPs, no redirects). Unaffected by `PUSH_RELAY=off`. *Known gap:* `pushHealth` / `pushOff` still only inspects APNs/relay status, so the F-Droid app ignores `pushOff`.
- **Clearing notifications (`/clear`):** when a thread stops needing you, `push:clear` sends a background APNs/FCM clear for `threadId` (at most once per delivered alert; not yet implemented for UnifiedPush).
- **Registration & verification (`/register`):** requires a live `https://<name>[.<region>].convex.site` deployment; the relay posts a one-time nonce to the caller's `/relay/verify` (`redirect: 'error'`, strict body/timeout bounds) so only the deployment owner can register or rotate keys (coordinated by `convex/relayInstallMachine.ts`). Self-hosted and custom-domain backends cannot register with Mike's relay — run your own `relay/` with your own keys and point `PUSH_RELAY_URL` at it.

Rate limits, streaming body caps (16 KB on relay routes, 1 KB on `/relay/verify`), and per-install / relay-wide quotas live in `relay/convex/relay.ts` and `verify.ts`. Failed push outcomes feed `pushHealth` -> `tb status` (`pushFailing`).

## Operator commands (Mike's relay)

Project `threadbear-relay` on team `mikec`: prod `impartial-hound-393` (`https://impartial-hound-393.ap-southeast-2.convex.site`), dev `clean-terrier-424`. Run from `relay/`:

- **Deploy (separate from `deploy-backend.mjs`):**
  ```sh
  npm ci && npx convex deploy
  ```
  Deploy `relay/` **before** deploying backend changes that depend on new relay routes or `FCM_SERVICE_ACCOUNT`.
- **Inspect stats & failure reasons:**
  ```sh
  npx convex run relay:stats --prod
  ```
- **Forget an install:**
  ```sh
  npx convex run relay:forget '{"installId":"i_..."}' --prod
  ```
- **Verify APNs key without a real device** (expects `400 BadDeviceToken` when Apple accepts the signing key):
  ```sh
  npx convex run apns:send '{"deviceToken":"0000000000000000000000000000000000000000000000000000000000000000","environment":"production","threadId":"probe"}' --prod
  ```
- **APNs key rotation:** shares Poddle's team APNs key. If Poddle's key rotates, update `APNS_KEY_P8` and `APNS_KEY_ID` on **both** `relay/` prod and Threadbear's main prod deployment.
