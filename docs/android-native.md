# Threadbear for Android (native)

Native Kotlin + Jetpack Compose Android client, ported from `ios/`. Lives in `android-native/` (not `android/`, which belongs to Keith's `platima/threadbear` Tauri wrapper so his merges stay conflict-free).

Talks only to the Convex mirror (`convex/phone.ts`) via `dev.convex:android-convexmobile` at its FFI layer (`MobileConvexClient`, raw JSON like Swift). `applicationId` is `com.mikerosoft.threadbear.android`.

## Layout & tests

- `kit/`: pure Kotlin (JVM) port of `ios/ThreadbearKit` (models, inbox/turn folding, markdown, pending commands, design reviews, transport). Run `./gradlew :kit:test` on the JVM with no device.
- `app/`: Jetpack Compose UI, Convex FFI transport, `EncryptedSharedPreferences` token store, screens, and ViewModels.
- Deliberately omitted vs iOS: Whisper (uses Android `SpeechRecognizer`), pull-peek bear, row-flight animation. Intentional parity gaps are tracked in `shared/cases/wire-rows.json` (`WireRowsTest.kt`) and `runner/src/parity.ts` / `draw-parity.ts` (`docs/parity.md`).

## Building & Pixel ADB workflow

Always build with `android-native/build.sh` (caps Gradle memory, single worker pair, disables Kotlin daemon; on macOS uses `~/Library/Android/sdk` and serializes via `lockf` + `scripts/one-build.sh`):

```sh
./android-native/build.sh :kit:test
./android-native/build.sh :app:assembleGithubDebug
./android-native/build.sh :app:assembleFdroidDebug
./android-native/build.sh :app:assembleGithubRelease
./android-native/build.sh :app:assembleFdroidRelease
```

- **Firebase config (`github` flavour):** `google-services.json` is kept out of git; the build reads it from `android-native/app/` or `~/.config/threadbear-android/` (without it, push stays off).
- **Pixel over Tailscale:** `adb connect pixel.<tailnet>.ts.net:5555`. **Trap:** a host whose adb key the Pixel hasn't authorized will keep popping "Allow USB debugging?" over the app until you run `adb disconnect`.
- **Debug vs release signing:** debug builds use the machine's debug key, so switching between debug and release APKs requires uninstalling and re-pairing once.

## Flavours (`github` vs `fdroid`)

Shared code lives in `app/src/main/`; proprietary Google dependencies are isolated in `app/src/github/` vs `app/src/fdroid/`:

| | `github` | `fdroid` |
|---|---|---|
| Distribution | GitHub Releases (`threadbear-android.apk`) | F-Droid store |
| Push | Firebase (`FirebasePush.kt`) via push relay | UnifiedPush (`UnifiedPushTransport.kt`, RFC 8291 Web Push direct from Convex, API 93+; ignores relay `pushOff`) |
| QR scanner | ML Kit Google code scanner (no CAMERA perm) | ZXing (requests CAMERA on tap) |
| Self-update | Checks GitHub releases every 6 h (`SELF_UPDATE = true`) | Disabled (`SELF_UPDATE = false`) |

CI runs `./android-native/check-fdroid-apk.sh` on every push to verify the `fdroid` APK contains zero `com.google.firebase`, `com.google.android.gms`, or `com.google.mlkit` classes (Apache-2.0 Tink/protobuf/Gson/ZXing/Material are allowed).

## F-Droid recipe & build quirks

- Store listing metadata lives in `android-native/app/fastlane/metadata/android/en-US/`.
- F-Droid recipe quirks (maintained in `fdroiddata`, draft in `~/dev/me/misc/threadbear-fdroid/` on M5):
  ```yaml
  subdir: android-native/app
  gradle:
    - fdroid
  rm:
    - vendor
  prebuild: printf "\nthreadbearRelease=%s\n" "$$VERSION$$" >> ../gradle.properties
  ```
  - **`rm: vendor`** is mandatory: removes the vendored Convex state-machines `.tgz` that F-Droid's source scanner rejects (unused by Android).
  - **Java 17 bytecode, no JDK 17 toolchain:** `jvmTarget` / `compileOptions` target Java 17 without pinning a JDK 17 toolchain so F-Droid's Java-21-only buildserver image can compile it.
  - **Version injection:** F-Droid auto-updates copy the last build block, so `prebuild` appends `threadbearRelease=$$VERSION$$` (takes precedence over `THREADBEAR_RELEASE`). Each GitHub release attaches `android-version.txt` (`versionCode`/`versionName`) for F-Droid's `UpdateCheckMode: HTTP` + `AutoUpdateMode: Version release/%v`.
  - **Native libs note:** Maven Central's `libconvexmobile.so` and `libjnidispatch.so` ship prebuilt binaries (Apache-2.0); F-Droid reviewers may require building them from source.
  - F-Droid signs with its own key, so switching between GitHub and F-Droid builds requires uninstalling and re-pairing.

## Releases & signing key ops

- `.github/workflows/android.yml` builds and attaches `threadbear-android.apk` (`github` flavour) + `android-version.txt` on every `release/YYYY-MM-DD` tag in `mikecann/threadbear` (skipped in forks).
- **Two-job isolation:** `apk` builds the unsigned APK with Gradle (no signing secrets) and passes its SHA-256 to `release`, which verifies the exact bytes and signs with `apksigner` without running Gradle or checking out code. All actions are SHA-pinned (`workflow-pins.test.ts`).
- **Versioning:** `THREADBEAR_RELEASE` or `-PthreadbearRelease=YYYY-MM-DD` sets `versionName` (`2026-11-12`) and `versionCode` (`20261112`). Local builds default to `dev` (code `1`, self-update disabled).
- **Signing key (`threadbear`, RSA 4096, cert SHA-256 `185d962a…c358` pinned in workflow):** stored in GitHub `android-release` environment secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_GOOGLE_SERVICES_JSON`), restricted to `release/*` tags (protected by "Only Mike writes tags" ruleset). Backup lives on the M5 at `~/.config/threadbear-android/release.jks` and `release-password` (used by local `*Release` builds). **Never lose this key:** Android rejects updates signed by a different key, forcing every user to uninstall and re-pair.
