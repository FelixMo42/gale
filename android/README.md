# Gale for Android

A small native app whose only job is home screen widgets. Gale itself stays a
PWA; a PWA can't put widgets on an Android home screen, so this app adds them.

- **Widget:** "Gale today" (`TodayWidget.kt`, Jetpack Glance): the date, the rest of
  today's calendar, the first open tasks and the Grow habit. Android refreshes it
  every 30 minutes; ↻ refreshes now; tapping it opens Gale.
- **Data:** one request, `GET /api/v1/devices/today` (`worker/features/devices`), with a
  read-only device token. Widgets can't sign in with a passkey, so a signed-in browser
  links the phone at **Settings → Phone widgets** and can unlink it there.
- **Linking:** "Link a device" shows a `gale://link?server=…&token=…` link. Open it on
  the phone (it opens this app), or paste it into the app.

## Install

1. Get the APK: the `android-latest` release on GitHub (built from `main`), or the
   `gale-android` artifact of any run of the **android** workflow (a zip with `gale.apk`).
2. On the phone, open `gale.apk` and allow installing from that app when Android asks.
3. In Gale on the phone, Settings → Phone widgets → Link a device → Open in the Gale app.
4. Add the widget: the app's "Add the widget to the home screen" button, or long-press
   the home screen → Widgets → Gale.

Every build is signed with the debug key in `app/debug.keystore`, so newer APKs
install over older ones. It's not a secret; it only signs this sideloaded app.

## Build locally

Needs JDK 17+ and the Android SDK (Android Studio installs both). Open `android/` in
Android Studio, or run `./gradlew assembleDebug` here with `ANDROID_HOME` set; the APK
lands in `app/build/outputs/apk/debug/`.

## Add a widget

1. If it needs new data, add fields to `TodaySummary` (`worker/features/devices/schema.ts`)
   or a new device-readable route next to `/today` in `worker/features/devices/api.ts`.
   Only add fields: installed apps keep reading the old ones.
2. Write a `GlanceAppWidget` plus a `GlanceAppWidgetReceiver`, register the receiver in
   `AndroidManifest.xml` with an `appwidget-provider` file in `res/xml/`.
