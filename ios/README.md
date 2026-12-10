# Threadbear for iPhone

The phone client for Threadbear: inbox, recent thread messages, replies (text
and photos), approvals, questions, sealed secrets (`ThreadbearKit/.../Secrets.swift`),
Hibernate/Den, new threads, thread sharing and push notifications. It talks only
to the Convex mirror (`docs/convex-backend.md`, `convex/phone.ts`), so it works
while the Mac is asleep; outbound actions queue in `commands` until the runner
returns.

## Layout and tools

- `ThreadbearKit/`: shared models, inbox ordering, Convex transport and
  `FakeBackend` sample data (`swift test` runs on macOS and in `./check.sh`).
- `Threadbear/`: SwiftUI app (iOS 18+, supporting XS Max).
- **Dictation (`Threadbear/Dictation.swift`):** Apple speech recognition or
  on-device Whisper (`large-v3-turbo` q8_0, 874 MB background download into
  `Threadbear/Whisper/`, `WhisperBinary/`). Debug builds accept `-WhisperTestWAV <path>`
  (simulator runs Whisper on CPU, ~50 s per clip).
- `scripts/sim-shots.sh [dir] [--dark]`: captures 6.9" App Store screenshots
  against `FakeBackend` sample data (see the script for `-Threadbear*` launch
  flags).
- `appstore/` and `scripts/appstore-*`: App Store Connect listing and manual
  release steps (`appstore/RELEASE.md`).
- `scripts/make-icon.swift`: generates the app icon from the shared mascot art.

## Mike's simulator and phone workflow

- **Worktree simulator (`scripts/sim.sh [boot|stop]`):** always use the
  simulator ID printed by `scripts/sim.sh` for your worktree (never pick a
  simulator from `simctl list`, which may belong to another thread) and `stop`
  it when done (`sim.sh` refuses to boot a third simulator).
- **Installing on Mike's phone (`scripts/install-phone.sh`):** after landing an
  `ios/` change in Mike's copy, install it on his phone yourself without asking
  using `taskpolicy -b ios/scripts/install-phone.sh` from the landed commit.
  This is the only way his phone stays current: no TestFlight builds. Run it in
  the background (10+ min), and never `tb land` or rebase while it compiles.
  Report in your reply whether it installed or why it could not (phone off wifi,
  asleep, or needing a restart for `cryptexd`). `"Unable to launch ... could not
  be unlocked"` at the end means the install succeeded. Uploading to App Store
  Connect still requires Mike to ask.

## Demo mode

"Look around with sample threads" at the bottom of the pair screen runs on
`FakeBackend` locally (used by App Review without a deployment token). Sample
data must stay free of Mike's personal projects or machines. Demo mode is not
persisted across launches and can be exited via Settings > Leave the demo.

## Pairing

The phone holds a phone token (`convex/tokens.ts`), never a runner key. The Mac
app (Settings > Phone & browser > "Show the code") displays a non-link QR code:
`TBPAIR1_` + base64url(`url=<https://….convex.cloud>&code=<tbp_…>&key=<runnerId>:<key>`).
The code works once for ten minutes; `PairView` scans it and exchanges it via
`tokens:claim` (docs/protocol/moves.md, "Devices"). The `key` is the runner's
secret-box public key needed to seal secret-card answers (docs/protocol/threads.md,
"Trusting the key").

For manual pairing, `swift ios/scripts/pair-qr.swift` issues and renders a code
without printing it or writing an image to disk. Neither scanner nor Paste
accepts legacy `threadbear://pair?url=…&token=…` links (any app can register
that URL scheme), and pairing tokens must never pass through the Mac clipboard.
The app verifies the token with `phone:me` before storing it in the Keychain
keyed by deployment. Debug builds also accept `http://127.0.0.1:3210` for a
local `npx convex dev` backend in the simulator.

## Push

`phone:registerDevice` registers the APNs token. Builds from `install-phone.sh`
are development-signed (`sandbox`); App Store Release builds
(`THREADBEAR_APS_ENVIRONMENT = production`) use `production`. Pushes go through
`convex/push.ts` and the push relay (`docs/push-relay.md`). Tapping a
notification opens its `threadId`.
