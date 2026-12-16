# Borewell Khata

A free, open-source money book for borewell drilling businesses: daily spending and income, labour
payments, points (bores) with rates and bills, and how much each diesel fill actually earned.

Android app. Works fully offline. No account, no sign-in, no ads, and **no internet permission**: your
numbers never leave the phone unless you choose to send them.

| Home | Add an entry | Worker account | Reports |
|---|---|---|---|
| ![Home screen with monthly balance and entries by day](docs/screenshots/home.png) | ![Sheet for adding money out](docs/screenshots/entry.png) | ![One worker's totals and payments](docs/screenshots/worker.png) | ![Monthly report and diesel vs earning](docs/screenshots/reports.png) |

<details><summary>More screenshots</summary>

| Labour | Points | Dark mode | Labour report PDF |
|---|---|---|---|
| ![List of workers](docs/screenshots/labour.png) | ![List of bores with bills and dues](docs/screenshots/points.png) | ![Home screen in dark mode](docs/screenshots/home-dark.png) | ![Printable labour report](docs/screenshots/labour-report-pdf.png) |

</details>

Names and amounts in the screenshots are made up.

## Features

- **Money in / Money out** in two taps, with category chips for borewell costs (diesel, casing pipe,
  bit/hammer, drill rods, oil, filters, tyres, salary, advances, bhatta, commission…).
- **Labour:** each worker's joining date, every payment with its reason and the time it was entered, and
  running totals (all time, this month, salary vs advance).
- **Points (bores):** depth × rate + casing × rate gives the bill automatically. Shows received and due.
- **Diesel vs earning:** link points to the diesel fill they were drilled on to see what each fill earned.
- **Reports:** monthly in/out/profit, spending by category, worker totals, money pending from customers.
- **Send to WhatsApp:** all data as 3 Excel sheets plus a backup file, or a printable **labour report PDF**.
- **In 6 languages:** मराठी, हिन्दी, தமிழ், తెలుగు, ಕನ್ನಡ and English, chosen on first start and changeable any time. Saved data stays the same whatever the language.
- **Light and dark mode**, large tap targets, and digits that line up in columns.

## Your data is protected

| Risk | Protection |
|---|---|
| Phone dies or app is killed mid-save | Every save is written to 3 places (app storage + 2 alternating files). On start the newest readable copy is used, so a half-written file is ignored. |
| Wrong delete | Delete only moves to the **Recycle bin** (More). Bring it back any time. |
| Wrong edit | **History** (More) keeps every add, edit and delete with old → new values. |
| Saved data unreadable | It is set aside untouched (never overwritten) and you are told to restore a backup. |
| Need an earlier day back | A backup is refreshed after each change and one is kept per day for 30 days. Your current data is backed up before any restore. |
| App deleted | Every change is also written to `Documents/BorewellKhata/auto`, which stays after uninstall. Install the app again and tap **Bring back my data**. Newer Androids also offer "Keep app data" when uninstalling. |
| Phone lost or broken | Turn on **automatic Google Drive backup** once (More). Every change is then copied to your own Drive. On the new phone tap **Bring back my data** and pick that file. Sending a copy to WhatsApp works too. |

A restore brings back every record with its original dates and entry times, plus the recycle bin and history.

### How can it back up to Drive without internet permission?

You pick the place once in Android's own file picker, and the app keeps that one file up to date. The Google Drive
app on the phone does the uploading. So there is no sign-in, no server, no API key and no app store involved, and any
other storage app that appears in the picker works the same way. See
[`BackupPlugin.java`](android/app/src/main/java/in/borewellkhata/app/BackupPlugin.java).

## Install

Download the APK from the [Releases](../../releases) page, open it on the phone, and allow installing from
that source once. On a new phone, tap **Bring back my data** on the first screen and pick your backup file.

## Build from source

You need Node 22+, JDK 21 and the Android SDK (platform 36). Android Studio includes both the JDK and the SDK.
Set `JAVA_HOME` to the JDK and `ANDROID_HOME` to the SDK folder.

```
npm install
npm test             # business-logic tests: money maths, reports, data safety, PDF, CSV
npm run apk:debug    # android/app/build/outputs/apk/debug/app-debug.apk
```

That is all you need to try changes on a phone. No signing key is required.

If the build says "Unable to delete directory" on Windows, the project is probably in a OneDrive folder that
locks files while syncing. Move it somewhere that isn't synced.

### Signed release builds

To publish your own version, change `applicationId` in `android/app/build.gradle`, then create a key once:

```
mkdir keystore
keytool -genkeypair -keystore keystore/borewell-khata.jks -storetype PKCS12 -alias borewell-khata -keyalg RSA -keysize 4096 -validity 36500
```

Create `keystore/keystore.properties`:

```
storeFile=borewell-khata.jks
keyAlias=borewell-khata
storePassword=...
keyPassword=...
```

Then run `npm run apk`. `keystore/` is git-ignored. Never commit it.

To preview the app in a browser while developing, serve `www/` with any static server, for example
`python -m http.server --directory www`.

## How the code is organised

| Path | What it is |
|---|---|
| `www/core.js` | All business rules and data safety: money in paise, reports, migrations, recycle bin, history, CSV, PDF. No UI code, fully covered by `test/core.test.js`. |
| `www/app.js` | Screens, phone storage, backups and sharing. |
| `www/index.html` | Markup and the design system (CSS variables, light/dark themes). |
| `www/fonts/` | IBM Plex Sans and IBM Plex Sans Devanagari (SIL OFL 1.1), bundled so the app works offline. |
| `android/` | Capacitor Android project. `npx cap sync android` copies `www/` into it. |

Money is always stored as whole paise (integers), never floating-point rupees.

## Releasing an update

1. Raise `versionCode` by 1 (and `versionName`) in `android/app/build.gradle`.
2. `npm run apk`, then install the new APK **over** the old app. Data stays.

Android only accepts an update signed with the **same key** as the installed app. If the key is lost, an
update can't be installed over the old app, and uninstalling erases the app's data (the backups in
Documents remain). Keep a private copy of `keystore/` off your computer.

## Translations

Each language is one file in [`www/lang/`](www/lang): the English text on the left, the translation on the right.
They were written carefully but **not yet reviewed by native speakers**, so corrections are very welcome: change
the right-hand side only and keep `{placeholders}` as they are. `npm test` checks that nothing is missing or broken.
To add a language, copy one file, translate it, and add it to `LANGS` in `www/i18n.js` and to `index.html`.

## Contributing

Issues and pull requests are welcome. Please:

- keep it simple enough for someone who has never used a banking app;
- never add network access, analytics or trackers;
- put any money or data logic in `www/core.js` with a test in `test/core.test.js`, and run `npm test`;
- check that new screens work on a 360 px wide phone in both light and dark mode.

## License

[MIT](LICENSE). Bundled fonts: [SIL Open Font License 1.1](www/fonts/OFL.txt).
