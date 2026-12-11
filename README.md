# ElectronIx DNC - Android app

Android app for ElectronIx Cloud DNC. It is a Tauri 2 mobile shell around the same
React/Vite web app as the cloud (`web/`, copied from `electronix-dnc-web` `web/`),
so the screens are shared. The app talks to **https://cloud.electronix.co.in**.

- App name: **ElectronIx DNC**
- App id: `in.co.electronix.dnc`

## How the API is reached

The web app calls relative paths (`/api/...`, `/healthz`). Inside the Android app
`web/src/lib/nativeFetch.ts` sends those to `https://cloud.electronix.co.in` through
Tauri's HTTP plugin (a native request, so no CORS change is needed on the server).
In a normal browser the file does nothing. To point at another server, build with
`VITE_CLOUD_BASE=https://your-server` and add that URL to
`src-tauri/capabilities/default.json`.

## What differs from the web site

- No offline service worker in the app (the screens ship inside the app).
- Invite links point at `https://cloud.electronix.co.in`, so they open for anyone.
- Plan checkout and the billing portal open in the phone's browser (Tauri opener
  plugin); the plan reloads when the person comes back to the app.
- Android launcher icons are in `src-tauri/icons/android` (made with `npx tauri icon`).
  After `tauri android init`, copy the `mipmap-*` folders into
  `src-tauri/gen/android/app/src/main/res/` if the defaults are still there.

## Debug APK from GitHub Actions

`.github/workflows/android-debug-apk.yml` installs the Android SDK/NDK, builds a
debug APK on every push and uploads it as the artifact `electronix-dnc-debug-apk`
(Actions tab, open the run, Artifacts). No secrets or signing keys are used.
GitHub Actions must be enabled for this repo (Settings > Actions) for it to run.

## Android back button

Goes back a step inside the app when there is one; otherwise the next press
closes the app.

## Build a debug APK (Windows, PowerShell)

1. Install Android Studio. In SDK Manager add: Android SDK Platform (API 34),
   SDK Platform-Tools, SDK Build-Tools, **NDK (Side by side)** and Command-line Tools.
2. Set environment variables (adjust the NDK version to the one installed):
   ```powershell
   $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
   $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
   $env:NDK_HOME = "$env:ANDROID_HOME\ndk\27.0.12077973"
   ```
3. Add the Rust Android targets:
   ```powershell
   rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
   ```
4. Install and generate the Android project (first time only):
   ```powershell
   cd web
   npm install
   npx tauri android init
   ```
   (`tauri` finds `../src-tauri` itself.)
5. Run on a phone or emulator: `npx tauri android dev`
6. Build a debug APK: `npx tauri android build --debug --apk`
   The APK ends up under
   `src-tauri\gen\android\app\build\outputs\apk\universal\debug\`.

No signing keys are in this repo. A release build for the Play Store needs your own
keystore, kept out of git (`*.jks`, `key.properties` are ignored).

## Status (first cut)

- Done: project set up, app id/name, cloud server wiring, service worker off in the
  app, invite/plan links, icons. Typecheck and web build pass.
- Not yet built as an APK, and the Rust side has not been compiled: the build machine
  used could not download the Android SDK/NDK.
- To do: see the list in the pull request / project notes.
