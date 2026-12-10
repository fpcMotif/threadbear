# The nightly parity run

Mike-only scheduled check (`scripts/parity/nightly.sh --check` at 2:00 and 4:00 from the M5) comparing rendered scenarios across Mac GPUI, iPhone Simulator, Android Emulator, and Web (`runner/test/helpers/scenario-list.ts`). Nothing in `check.sh`, CI, or setup runs it.

## Host prerequisites (Tinker Desk)

Selects a host from `THREADBEAR_PARITY_HOST` or `checkHosts` (skips unreachable hosts, Linux hosts, and Macs lacking Desk Runner):
- Xcode + iOS Simulator, Chrome, Desk Runner (`~/.local/bin/desk`).
- Android SDK and headless 2 GB emulator installed at `/Volumes/TinkerSSD/android-parity`.
- A Claude small-model pool (`models.pool`) on the M5 for Opus visual comparison (`looks.ts`).

## Running & outputs

- Test from a worktree (commit first — copies that ref):
  ```sh
  THREADBEAR_PARITY_REF=HEAD scripts/parity/nightly.sh
  ```
- Output goes to `~/Library/Caches/Threadbear/parity/<time>/`: `index.html` (4-way gallery), `results.json` (`failures`, `differences`, `lookErrors`), and per-platform logs (`web.log`, `ios.log`, `android.log`, `mac.log`, `mac-build.log`, `run.log`). A 2-hour timeout tails the last active step log into `run.log`.

## Traps

- **GPUI build path on home disk:** builds into `~/.cache/threadbear-parity/gpui-target` on the host's internal disk, **not** `remote.sh`'s folder on Tinker Desk's external SSD (hard links on the external SSD trigger a macOS privacy prompt that a locked screen cannot dismiss).
- **Debug-only auto-pairing:** iOS takes `-ThreadbearPair` and Android takes `parityUrl`/`parityToken` intent extras (`AppModel.pairForParity`, local HTTP backend only).
- **Quota reporting:** if no Claude login has room for `looks.ts`, the schedule alerts once and suppresses repeats until a subsequent comparison run succeeds.
