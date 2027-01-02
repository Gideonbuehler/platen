<p align="center">
  <img src="branding/platen-mark.svg" width="112" alt="Platen">
</p>

# Platen

[![CI](https://github.com/Gideonbuehler/platen/actions/workflows/ci.yml/badge.svg)](https://github.com/Gideonbuehler/platen/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Self-hosted photo and video backup for Unraid, with a mobile app that backs up
your camera roll automatically.

An alternative to Immich that is deliberately lighter to run and nicer to look
at: two required containers instead of four, Redis as an optional cache rather
than a dependency, and a justified timeline that shows your photos at their
real aspect ratios instead of cropping everything into squares.

```
platen/
├── server/     Fastify API + background job worker (TypeScript)
├── web/        React web client, built into the server image
├── mobile/     Expo app for iOS and Android
├── shared/     API types the server and web client both compile against
└── docker/     Dockerfile, compose stack, Unraid template
```

---

## What it does

- **Automatic phone backup** — the mobile app uploads new photos and videos in
  the background, with layered de-duplication so a re-scan costs almost nothing.
- **Justified timeline** — rows fill the width edge to edge and every photo
  keeps its aspect ratio. Panoramas stay panoramas.
- **Videos** — stored, thumbnailed via ffmpeg, and streamed with byte-range
  requests so seeking works.
- **Upload into an album** — on the web, **Add photos** inside an album, or
  **Upload** and pick one. Files dropped on an open album go into it too. They
  join as they arrive, also ones already in your library, and people in a
  shared album hear of it once. On an iPhone, keep Platen open while it uploads.
- **Uploads that carry on** — a lost connection, a reload or a server restart
  costs seconds, not the whole file: large files go up in pieces, and choosing
  the same photos again picks up where they stopped.
- **Uploads on every device** — whatever one of your devices is uploading, the
  web version and the phone app show on the others, with how far it is.
- **Desktop app** — Platen in its own window, with [folder backup](#the-desktop-app).
- **iPhone backup without an app** — a shortcut in Apple's Shortcuts app can
  send each day's new photos by itself. See
  [Backing up an iPhone](#backing-up-an-iphone).
- **iPhone photos** — HEIC is decoded on the server, so it shows everywhere. A
  Live Photo's still and .mov are put back together as one photo that plays,
  however and in whatever order the two files arrive; both originals are kept.
  Downloading one on the web gives both files in a zip. Import the two together
  into Photos on a Mac to have the Live Photo back; a website cannot save one to
  an iPhone's Photos, only an app can.
- **Camera RAW** — .ARW, .CR2/.CR3, .NEF, .DNG and friends are stored untouched.
  libvips cannot decode RAW, so previews come from the full-size JPEG the camera
  embeds, extracted with exiftool. You get a real thumbnail and the untouched
  original.
- **Albums and sharing** — share with another account on your server, or mint a
  public link with an optional password and expiry. A public link shows only
  your own photos, never ones a collaborator added to the album.
- **Locked albums and a secure folder** — lock albums with one PIN of 4 to 6
  digits, the same for all the albums you lock, or move photos into a secure
  folder opened with your account password. Locked photos leave the timeline,
  search, People, Places, memories and public links. Locking works on shared
  albums too: each person in one opens it with a PIN of their
  own, so nobody has to give theirs away. Deleting a locked album
  asks for the PIN again. Any album can also just hide its cover. This keeps
  people using your account or phone out; it does not encrypt the files, so
  whoever can read the server's disk still can. A phone's own gallery app also
  keeps its copy, unless you delete it there. Forgot the PIN? Choose a new one
  with your account password. For now, while this is being tested, PINs (never
  account passwords) are also kept in plain text in the database's
  `plain_album_pins` table, so use one you use nowhere else.
- **Find albums** — search them by name, sort them by date or name, and show only
  the shared, regular or private (locked) ones. Locked albums stay folded away at
  the bottom. Add a photo to an album from the photo itself, too.
- **Your colors** — pick a color theme, or any color of your own, and light or
  dark, in Settings on the web and in the phone app. The color follows your
  account.
- **Natural-language search** — CLIP embeddings in pgvector, so "beach at
  sunset" finds the photo without you ever having tagged it. Optional.
- **Search that combines things** — "Sam at the beach in Spain last summer" is a
  person, a description, a place and a date at once. Works with groups, "Sam and
  Anna", "without Anna", "since 2020", "two years ago" and "videos of…". Each
  part it understood shows as a label you can tap to take back.
- **Place names** — the city and country a photo was taken in, worked out on your
  server from a list that comes with it. Your photos' locations are never sent
  anywhere to look them up.
- **People** — faces are detected, grouped, and named. Off by default; turn on
  with `ENABLE_FACES=true`. Optional.
- **Multi-user** — each person's library is private to them; an admin manages
  accounts and quotas.
- **Trash** — deletes are recoverable for 30 days before the bytes are removed.
- **Optional Redis cache** — keeps thumbnails in RAM. Measured ~5x faster to
  serve, and 7x better at the 95th percentile, which is what smooths scrolling.
  The compose file runs it by default; drop the service and blank `REDIS_URL`
  for a two-container install.

---

## Quick start on Unraid

### 1. Get the files onto the server

```bash
cd /mnt/user/appdata
git clone <your-repo-url> platen
cd platen
```

### 2. Configure

```bash
cp .env.example docker/.env
```

Edit `docker/.env`. Two values must be changed:

```bash
# Generate each of these with: openssl rand -hex 32
JWT_SECRET=...
POSTGRES_PASSWORD=...

# The address your PHONE will use. Not localhost.
PUBLIC_URL=http://tower.local:2283

# Where the photos actually live — an array share you back up.
LIBRARY_PATH=/mnt/user/photos
# Regenerable, so cache/SSD is ideal and it needs no backup.
THUMBS_PATH=/mnt/user/appdata/platen/thumbs
DB_PATH=/mnt/user/appdata/platen/db
```

### 3. Start it

```bash
docker compose -f docker/docker-compose.yml up -d
```

This pulls the published image, `ghcr.io/gideonbuehler/platen:latest`. To
build from this checkout instead, add the build override:
`docker compose -f docker/docker-compose.yml -f docker/docker-compose.build.yml up -d --build`
(a locally built image cannot be checked for updates).

Open `http://tower.local:2283`. The first account you create becomes the
administrator. Self-registration is off by default — invite everyone else from
**Settings → People**.

The server runs as `PUID:PGID` (99:100, Unraid's `nobody:users`, unless you
set otherwise), so the files it writes belong to the same owner as everything
else on your shares. Earlier builds ran as root: on the first start after
upgrading, the container hands the library, thumbnail and temp folders to that
user. That is a one-off recursive `chown`, so a large library on spinning disks
can take a few minutes to come up that once.

The compose file labels the containers for Unraid, so the Docker tab shows the
Platen icon and a **WebUI** entry in the container's menu. Unraid caches icons
by container name: if an older icon sticks after an update, delete
`/var/lib/docker/unraid/images/platen-icon.png` and reload the Docker tab.

### Updating

`:latest` is rebuilt every time a change lands on `main` and passes CI.

**From the Unraid Docker tab (recommended).** Unraid can only check and apply
updates for containers it created from a template; a container started with
`docker compose` on the command line shows up on the Docker tab, but Unraid
will not update it. Switching the app container over is a one-time step:

1. In the Unraid terminal:

   ```bash
   cd /mnt/user/appdata/platen
   git pull
   bash docker/unraid-template.sh
   ```

   This writes an Unraid template with the values from your `docker/.env`
   already filled in, restarts the database and cache with
   `docker/docker-compose.unraid.yml`, checks the app will be able to reach
   them, and removes the compose-run app container.
2. **Docker → Add Container**, choose **platen** under *User templates*, check
   the values and click **Apply**.

The app container sits on Docker's ordinary `bridge` network, like your other
containers, so there is no custom network and no Unraid setting to change.
Containers on that network cannot find each other by name, so the override
publishes the database and cache on the bridge's own address,
`172.17.0.1:25432` and `172.17.0.1:26379`, which containers and the Unraid host
can reach and the rest of your LAN cannot.

From then on: **Check for Updates**, then **apply update**. The database and
cache stay in compose and rarely need updating. If you ever start them by hand,
include the override, and name the services so compose does not try to start a
second app container:

```bash
docker compose -f docker/docker-compose.yml -f docker/docker-compose.unraid.yml up -d platen-db platen-redis platen-db-backup
```

**From the command line,** if you keep everything in compose:

```bash
docker compose -f docker/docker-compose.yml pull
docker compose -f docker/docker-compose.yml up -d
```

(or `npm run docker:update`). With the Compose Manager plugin, **Update Stack**
does the same.

Database migrations run by themselves when the new version starts, and your
photos, thumbnails and settings live in the mapped folders, so updating never
touches them. To stay on a fixed version instead, set `PLATEN_TAG` in
`docker/.env` (for example `0.2`), or the template's repository to
`ghcr.io/gideonbuehler/platen:0.2`.

---

## The mobile app

The app is not on the App Store or Play Store — you build it yourself, which is
the trade for it talking only to your own server.

```bash
cd mobile
npm install
npx expo prebuild          # generates the native projects
npx expo run:android       # or: npx expo run:ios
```

### Building the app yourself

There are two routes, and the cloud one is far less work.

**Cloud (no Android SDK needed).** Builds on Expo's servers and hands back an
installable APK:

```bash
npx eas build --profile preview --platform android
```

**After that, updates arrive by themselves.** The app checks for a new version
each time it opens and switches to it the next time it starts (Settings → Check
for updates does it on demand). To publish one by hand:

```bash
npx eas update --branch preview --message "What changed"
```

To publish automatically, add an `EXPO_TOKEN` repository secret on GitHub
(expo.dev → Account settings → Access tokens): every merge to `main` that
touches `mobile/` and passes CI then publishes itself
(`.github/workflows/mobile-update.yml`). An update only reaches builds with the
same native code, so a change that adds a native module still needs a new
`eas build`; until then installed apps simply keep the version they have.

**Locally.** `npx expo run:android` needs a full Android toolchain. Android
Studio alone is not enough — an older SDK will fail with
`SDK location not found` or a missing platform. You need:

| | Version | Why |
| --- | --- | --- |
| JDK | 17 or 21 | React Native 0.76 |
| SDK Platform | **android-35** | `compileSdkVersion` |
| Build-Tools | **35.0.0** | |
| NDK | **26.1.10909125** | Native modules compile C++ |

Install them from Android Studio's **SDK Manager** (tick *Show Package
Details* to pick exact versions). Then point Gradle at the SDK by creating
`mobile/android/local.properties`:

```
sdk.dir=C:/Users/you/AppData/Local/Android/Sdk
```

Use forward slashes. Java `.properties` treats a backslash as an escape
character, so a Windows path written with single backslashes silently becomes
nonsense. The file is machine-specific and gitignored, along with the whole
generated `android/` directory.

**In the app:** enter your server address (`tower.local:2283` — the scheme is
optional), sign in, then tap your picture at the top right of **Photos**,
open **Backup** and turn it on.

Four tabs: **Photos, Search, Albums and For You**.

- **Photos** is the timeline, with chips across the top to narrow it to
  favourites, videos, screenshots or what is not backed up yet. Your picture
  at the top right holds Backup and Settings, and its badge shows at a glance
  whether the phone is backed up: a tick, a dot while photos are waiting, or a
  crossed-out cloud when backup is off. That is the question this app exists
  to answer, so it sits on the screen you open anyway.
- **For You** leads with **On this day**: a big card per year that plays the
  day as a story (tap for the next photo, hold to pause, swipe down to close).
  Below are the people in your photos, your groups of them, Favourites, Places
  and Lookalikes as tiles, and links to Archive and Trash.

Search falls back to filenames and camera details when the server has
`ENABLE_ML=false`, so the tab is never simply dead.

**Photo size.** Pinch any photo grid to show fewer, bigger photos or more,
smaller ones (2 to 6 per row), or set it under **Settings → Photos per row**.
On the web, use the size slider above the timeline or pinch / Ctrl+scroll over
the grid. Both remember the choice on that device.

### Home-screen widgets

On Android and on iOS 17+:

- **Platen photo** shows a photo from this day in past years, or a favourite
  when there is none, and changes every few hours. Tap it to open the photo.
- **Platen backup** shows how much of the camera roll is backed up, when it
  last ran, and whether it is waiting for Wi-Fi or a charger.

On Android only, for now:

- **Platen memories**, a collage of up to four photos from this day in past
  years (or favourites), with how long ago across the bottom.
- **Platen recent**, your four newest photos in a strip; tap one to open it.
- **Platen library**, how many photos, videos and people, and the space used.

The app prepares what the widgets show whenever it opens and after every
backup run; the widgets never talk to the server themselves. They are native
code, so they need a fresh build (`npx expo prebuild --clean`, or an EAS build),
not just a JavaScript update.

The app runs on React Native's older architecture for now
(`"newArchEnabled": false` in `app.json`). The widget library's release for
this Expo version starts its background drawing with the old architecture's
API, so under the new one Android never drew the widgets and they showed up
transparent. Its newer releases fix that but need Expo 54.

iOS needs two things from your Apple developer account before it will build:
add your Team ID to `mobile/app.json` as `expo.ios.appleTeamId`, and allow the
App Group `group.com.platen.app` for the app's bundle ID (EAS Build can set
this up when it creates the provisioning profiles). The widget lives in
`mobile/targets/widget/`.

### Shared albums

Any album can be shared. In the album, tap ⋯ → **Invite people by text**: your
messaging app opens with a link to write to whoever you like. The link opens a
page on your server showing the album, with a button to open it in the app and
a way to join on the web. Someone without an account can create one through
the link, even with sign-ups turned off. Links work for 30 days.

The albums on your phone show up in Platen by themselves, ready to share (see
**Phone albums in Platen** below). The camera roll is left out, but a folder's
⋯ → **Mirror in Platen** under **On this phone** brings in any folder, the
camera roll included.

On an iPhone, the Albums tab lists your own albums first, then the built-in
ones (Screenshots, Favorites, Selfies, Videos, Recents…). iOS only lets an app
list or read albums when it may see **all** photos, so with "Selected photos"
access the tab shows a card with a button to Settings instead.

On the website (the way in on an iPhone, which has no app yet), an invitation
link opens a page that shows the album and lets someone create an account or
sign in and join. On Android it also offers to open the link in the app. The
album then shows under **Shared with you** in Albums, with who it is from. On
the web, people in an album can invite others by text (the album's **People**
button), the owner can take people out, and anyone else can leave. Comments,
reactions, captions and the Activity feed are in the app only.

A shared album has two tabs. **Photos** is the album; **Activity** is what
happened in it: photos people added, with the caption they added them with,
comments, and who joined, with a box to say something. Photos take one
reaction per person and their own comments (open one and tap ♡ or 💬).
People you share with can add their own photos, take out only theirs, and
leave whenever they like.

Others' photos can be saved to your phone's gallery, one at a time from the
viewer, all at once from the album's ⋯ menu, or by themselves as people add
them (⋯ → **Save new photos to this phone**, on Wi-Fi). They go in at full
quality, in a phone album named after the shared one, and backup leaves them
alone: they are already in Platen.

#### Notifications

The app tells you when someone adds photos, comments, reacts to your photo, or
joins. Out of the box it checks every time you open it and every 15 minutes or
so in the background (Android decides exactly when).

For notifications the moment something happens, the Android build needs
Firebase, which is how Android delivers pushes (free):

1. Create a project at [console.firebase.google.com](https://console.firebase.google.com),
   add an Android app with the package name `com.platen.app`, and download
   `google-services.json` into `mobile/`.
2. Add `"googleServicesFile": "./google-services.json"` under `expo.android`
   in `mobile/app.json`.
3. In Firebase, Project settings → Service accounts → **Generate new private
   key**, then upload it to Expo: `eas credentials` → Android → production →
   Google Service Account → **Push notifications (FCM V1)**.
4. Build the app again.

Pushes go from your server through Expo's push service to Google, so the album
name and what was said leave your server. Turn **Notifications** off in
Server settings (or set `PUSH_NOTIFICATIONS=false`) to keep them in; the app
then goes back to checking for itself.

**In a browser**, turn them on under **Settings → Notifications**, once per
browser. There is nothing to set up on the server: it makes its own keys the
first time. Three things to know:

- Browsers only allow notifications on an `https` address, so Platen has to be
  behind a reverse proxy (or a tunnel) with a certificate.
- On an iPhone or iPad (iOS 16.4 or later) they only work from the Home
  Screen: in Safari tap Share → **Add to Home Screen**, open Platen from there,
  and turn them on in its settings.
- They go from your server straight to the browser maker's push service
  (Google, Apple, Mozilla or Microsoft), encrypted so that only your browser
  can read them. The server has to be able to reach the internet for that.

Signing out turns them off in that browser. **Notifications** in Server
settings turns them off for everyone.

#### Phone albums in Platen

Every album on the phone (Android: its folders, like Screenshots or WhatsApp
Images; iOS: your own albums) shows up as a Platen album by itself, so any of
them can be shared without making it again. The camera roll is left out (it is
the whole library, which the timeline already is), and so are the phone albums
Platen makes for photos saved from other people's albums.

- A mirrored album holds the Platen copies of its photos, so it fills in as
  backup sends them; its screen offers **Back up now** for the rest.
- It follows the phone album: photos added or taken out there are added or
  taken out here, and a rename there renames it (unless you renamed it in
  Platen). Photos added in Platen by hand, or by people it is shared with,
  are never taken out.
- It is private until you share it, like any album.
- An album you made by hand with the same name becomes the mirror, rather than
  getting a twin. Not if other people can see it (shared, invited or linked):
  then the phone album gets a private album of its own.
- When the phone album is deleted, its Platen album goes too, unless it has
  been shared, linked or added to by hand: then it stays, as an ordinary album.
- Deleting a mirrored album in Platen, or ⋯ → **Stop mirroring the phone
  album**, stops it for good; Backup → **Phone albums in Platen** turns
  mirroring off, or brings back the stopped ones.
- Folders shared with the old ⋯ → **Share as a Platen album** carry on as
  mirrors of the same album. Unlike before, a photo taken out of the folder
  now leaves the album too, and photos waiting for upload go with backup (or
  the album's **Back up now**) rather than by themselves.

### How reliable is background backup, honestly?

- **Android** — automatic. Backup runs every 15 minutes or so (an inexact
  alarm, which Doze moves into its maintenance windows), survives the app
  being swiped away, and resumes after a reboot. Phones that put apps to sleep
  (Samsung's *Sleeping apps*, battery *Restricted* or *Optimised* on some
  makes) can stop it altogether: set Platen's battery use to **Unrestricted**.
  Backup → **Recent runs** shows when it last ran and why each run uploaded,
  waited ("Skipped: not plugged in") or failed; on a computer,
  `adb logcat -s ReactNativeJS` shows the same lines as they happen.
- **iOS** — partly. Apple gives no API that guarantees background execution.
  The app takes whatever opportunistic windows iOS offers (which get more
  frequent the more you use the app) **and** runs a full sync every time you
  open it. In practice: open the app once a day and nothing is ever missed.

Anyone claiming a continuous iOS background uploader is working around this the
same way — with a foreground sync.

---

## Backing up an iPhone

A web page cannot read an iPhone's photos by itself, but Apple's Shortcuts app
can. On the web, **Settings → iPhone backup** makes a private key and lists the
steps for a shortcut that sends the last few days' photos to Platen, which you
can then run automatically.

- The key only adds photos. It cannot see, change or delete anything. Remove it
  in the same place; changing your password removes it too.
- Photos already in Platen are skipped, and ones in its trash stay there.
- It depends on iOS: a run can be skipped or stopped while the phone is locked,
  long videos may fail, and a Live Photo may arrive as a still. Check **last
  used** in Settings now and then, and upload older photos yourself.
- Use an `https` address away from home. Some proxies limit an upload's size
  (Cloudflare: 100 MB), which long videos exceed.

## The desktop app

Your library in its own window, and a backup for folders on the PC. Choose the
folders under **Folder backup** (your name, bottom left, or the icon by the
clock); new photos and videos in them, subfolders included, are uploaded by
themselves, with the window closed too. It only ever copies: nothing on the PC
is changed, deleting a photo from the PC leaves it in Platen, and deleting it in
Platen does not bring it back from the folder.

**Installing it on Windows:** download the newest `Platen-Setup` file from the
[desktop release](https://github.com/Gideonbuehler/platen/releases/tag/desktop).
It is not signed, so the first time Windows says it does not know the app:
**More info**, then **Run anyway**.

After that it updates itself. It looks for a new version every few hours,
downloads it, and installs it once its windows are closed and nothing is
uploading, or when you quit it. **Restart to update** under **Folder backup**
does it at once. The window shows your server's own web version, so that part
changes when the server does; keep the server up to date as well, since the app
expects one at least as new as itself.

A change to `desktop/` that reaches `main` is published by
`.github/workflows/desktop-release.yml`. A fork should put its own address under
`build.publish` in `desktop/package.json`.

To build the installer yourself, on the system it is for:

```bash
cd desktop
npm install
npm run dist     # desktop/release/Platen-Setup-<version>.exe
```

## Signing in

Each person signs in with an email and password. **Settings → Two-step
sign-in** adds a code from an authenticator app (Google Authenticator,
1Password, Authy and so on): scan the QR code, type the code it shows, and save
the ten recovery codes it gives you. Each recovery code signs you in once
without your phone. If someone loses both, an administrator can switch it off
for them under **Settings → People → Reset two-step**. Worth turning on if
Platen is reachable from outside your home.

Two-step sign-in is set up on the web; the phone app asks for the code when you
sign in.

## Configuration

Most of these can also be changed while Platen is running, from **Settings →
Server** on the web or **Settings → Server settings** in the app (admins only).
A value saved there is stored in the database and wins over the container's
environment variable; **Reset** goes back to the container's value. Trusted
proxies and the search model are read once at startup, so those two take effect
after a container restart. Secrets, the database URL, ports, path mappings and
`PUID`/`PGID` stay on the container, since the server needs them before it can
read anything else.

| Variable | Default | What it does |
| --- | --- | --- |
| `PUBLIC_URL` | `http://localhost:3000` | Address the phone and share links use. Must be reachable from your devices. |
| `JWT_SECRET` | — | **Required.** Signs login tokens. Changing it signs everyone out. |
| `DATABASE_URL` | — | **Required.** Postgres connection string; needs the pgvector extension. |
| `ALLOW_REGISTRATION` | `false` | Let anyone who can reach the server create an account. Invitations to shared albums let people sign up either way. |
| `PUSH_NOTIFICATIONS` | `true` | Notify phones (through Expo's push service) and browsers (encrypted, through their own) about shared albums. Off keeps album names and comments on the server; phones then check for themselves. |
| `ENABLE_ML` | `true` | Natural-language search. Off skips a ~250 MB model download and its CPU cost. |
| `ML_MODEL` | `Xenova/clip-vit-base-patch32` | Must be a 512-dim CLIP model to match the database column. |
| `ENABLE_FACES` | `false` | Face detection and people grouping. Adds ~190 MB of models and real CPU per photo. |
| `FACE_MIN_SCORE` | `0.7` | Detector confidence floor. Below ~0.7 you start collecting things that merely look like faces. |
| `FACE_MATCH_THRESHOLD` | `0.38` | Similarity above which two faces are the same person. Higher = stricter. |
| `FACE_MIN_CLUSTER_SIZE` | `2` | Faces a person needs before appearing. Stops one-off strangers becoming people. |
| `JOB_CONCURRENCY` | `3` | Thumbnails/embeddings processed at once. Roughly one per core you'll spare. |
| `TRASH_RETENTION_DAYS` | `30` | How long deleted photos stay recoverable. |
| `MAX_UPLOAD_BYTES` | 8 GiB | Ceiling on a single file. |
| `REDIS_URL` | `redis://platen-redis:6379` in the compose file, empty otherwise | Optional thumbnail cache. Empty means no Redis and everything is served from disk. |
| `REDIS_MAX_MEMORY` | `512mb` | Hard ceiling on the Redis container. It evicts the coldest thumbnails rather than growing. |
| `REDIS_TTL_SECONDS` | 7 days | How long a cached thumbnail lives. |
| `EXTERNAL_ROOT` | `/data/external` | Every external library must live under this path. |
| `PUID` / `PGID` | `99` / `100` | User and group the server runs as, and so the owner of every file it writes. 99:100 is Unraid's `nobody:users`; elsewhere use the owner of your photo folders. |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | Which peers may report the client's IP in `X-Forwarded-For`. The default trusts a reverse proxy on the same host or LAN. `true` trusts everyone, which lets any client dodge the login rate limit. |

---

## How it works

### Storage layout

```
/data/library/<userId>/<yyyy>/<MM>/<assetId>.jpg   originals, never modified
/data/thumbs/<userId>/<assetId>/thumb.webp         320px  grid tile
/data/thumbs/<userId>/<assetId>/preview.webp       1600px lightbox
/data/tmp/                                         in-flight uploads
```

Originals are written once and never touched again. Everything under
`/data/thumbs` is regenerable from **Settings → Maintenance**, so it does not
need to be in your backup plan — only `/data/library` and the database do.

### De-duplication

Uploads are keyed on the SHA-256 of the file's bytes, hashed on the server as
it streams to disk. `UNIQUE (owner_id, checksum)` makes a re-upload physically
impossible, so the API answers `duplicate: true` instead of storing a second
copy.

The phone layers two caches on top of that, purely for speed:

1. A local ledger of already-uploaded camera-roll ids — the hot path.
2. `GET /api/assets/device/:deviceId`, which rebuilds that ledger after a
   reinstall so a fresh install doesn't re-send a library the server has.

Hashing on the phone was deliberately rejected: reading a 4 GB video into JS to
digest it costs far more than letting the server hash bytes it already receives.

### Capture times

EXIF `DateTimeOriginal` is bare wall-clock text with no timezone. Platen
re-anchors it so the time you see always matches the time the camera recorded —
whether the server runs in UTC and you're in Berlin, or the other way round.
When a photo does record a UTC offset, that's stored too and used for display.

Without this, an evening photo can slide into the next day's row depending on
where the server happens to live.

### People

Two InsightFace models run through onnxruntime, which the CLIP stack already
pulls in — so faces cost no extra container and no second runtime:

- **SCRFD** (17 MB) finds faces and five landmarks per face.
- **ArcFace** (174 MB) turns each face into a 512-d identity vector.

Between them sits the step that actually decides whether this works: each face
is warped onto a canonical 112×112 layout using those landmarks, so the
recogniser sees every face presented the same way. Feeding it a plain crop
instead is the usual reason home-grown face grouping produces groups that look
arbitrary.

Grouping is incremental rather than a periodic global re-cluster. Each new face
joins the nearest person within the threshold, or starts a new one. That keeps
names stable — a global re-cluster reshuffles membership, and a person you have
named must not silently absorb someone else because you added a holiday album.
The cost is order-dependence, which is what the merge tool in the UI is for.

**Same person?** suggestions do most of that merging for you. Each person's
faces are averaged, and two people whose averages are at least as alike as
`FACE_MATCH_THRESHOLD` (the bar a single face has to clear to join a group)
are offered as a pair to merge: at the top of **People** on the web, and under
**For You** on the phone. People already given different names are never
paired, and "Not the same" is remembered.

When the grouping is wrong about a photo, open the person on the web, select
it (one or many) and choose **Not them**: say who it is, or just take it out.
**Change picture** there picks the face shown for them. Scanning all faces
again starts the grouping over, and with it these corrections.

Note the models are published for non-commercial research use. Fine for a
personal library; check the licence before shipping anything built on it.

### The Redis cache, and what it is not

Redis is optional and holds **only thumbnails and previews** — never your
originals, never the database. That distinction is the whole design:

- Redis keeps everything in RAM, so storing originals there would mean buying
  as much memory as you have photos.
- It is a cache. It evicts under pressure and starts empty after a restart.
  Anything that cannot be regenerated has no business in it.
- Large values block its single event loop while being serialised, which is why
  values above `REDIS_MAX_VALUE_BYTES` are served straight from disk instead.

Everything cached is a copy of a file already on disk, so the cache being cold,
evicted, full or entirely absent only ever costs a little speed. Persistence is
switched off in the compose file for the same reason — writing out a copy of
something already on disk is pure overhead.

Measured locally over 330 requests, warm both ways:

| | mean | p50 | p95 | max |
| --- | --- | --- | --- | --- |
| From disk | 7.2 ms | 6.0 ms | 15.6 ms | 23.7 ms |
| From Redis | 1.5 ms | 1.4 ms | 2.1 ms | 4.2 ms |

The p95 column is the one that matters: tail latency is what you feel as stutter
when a grid fires a few hundred thumbnail requests at once. Expect a bigger gap
on an Unraid array of spinning disks and a smaller one if your thumbnails
already live on an SSD cache pool.

If Redis goes away mid-request the server keeps serving from disk, reports
itself degraded in **Settings**, and reconnects on its own — verified by
killing the container under load.

### Background jobs

The queue is a Postgres table drained with `FOR UPDATE SKIP LOCKED` — no Redis,
one less container, and more than fast enough at photo-library scale. Uploads
return as soon as the bytes are safe on disk; metadata, thumbnails and
embeddings follow behind, so a phone on a slow link is never held open.

---

## Development

```bash
npm install
docker run -d --name platen-db \
  -e POSTGRES_USER=platen -e POSTGRES_PASSWORD=dev \
  -e POSTGRES_DB=platen -p 5432:5432 pgvector/pgvector:pg17

cp .env.example .env      # point DATABASE_URL at localhost:5432
npm run dev               # API on :3000, web on :5173
```

`npm run typecheck` covers all three TypeScript projects, `npm run lint` all
four (the mobile app included), and `npm test` runs the unit tests; the mobile
app has its own under `cd mobile && npm test`. The integration tests drive the real API against a real
Postgres, so they need a database they are allowed to wipe:

```bash
docker run -d --name platen-test-db -e POSTGRES_USER=platen \
  -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=platen_test -p 5433:5432 \
  pgvector/pgvector:pg17

TEST_DATABASE_URL=postgres://platen:dev@localhost:5433/platen_test \
  npm run test:integration
```

Every test file drops and recreates that database's schema, so never point
`TEST_DATABASE_URL` at a database you care about.

Migrations in
`server/migrations/` are numbered, applied in order inside a transaction, and
recorded in `schema_migrations`; there are no down migrations, because rolling
forward is safer for a system holding irreplaceable data.

---

## Backups

Platen is where your photos live, so it needs a backup of its own:

- `/data/library` — the originals. Irreplaceable.
- The database — accounts, albums, favourites, people's names, share links,
  two-step sign-in and settings. Backed up for you every night (below).
- `/data/thumbs` — skip it. Regenerable in one click.

### Nightly database backups

The `platen-db-backup` container writes a compressed copy of the database to
`DB_BACKUP_PATH` (in `docker/.env`; put it on the array). It makes one when it
starts if there is none from the last day, then one every night at
`DB_BACKUP_HOUR` (3am by default, in the container's `TZ`), and keeps the newest
`DB_BACKUP_KEEP` (14). It uses the database's own image, so the dump always
matches the server version. **Settings → Library recovery** shows the latest
backup, or the error if the last one failed. Logs: `docker logs platen-db-backup`.

Existing installs: after `git pull`, start it with
`docker compose -f docker/docker-compose.yml up -d platen-db-backup` (add
`-f docker/docker-compose.unraid.yml` if you switched to the Unraid template).

To restore one, stop Platen, then:

```bash
docker stop platen
docker cp /mnt/user/backups/platen-db/platen-2026-11-29_030000.dump platen-db:/tmp/restore.dump
docker exec platen-db pg_restore -U platen -d platen --clean --if-exists /tmp/restore.dump
docker start platen
```

### If you lose the database

Originals are stored as `<id>.jpg`, so the filenames on disk carry nothing.
Without help, losing Postgres would leave a correctly-dated pile of UUIDs: no
names, no albums, no favourites.

So every original has a small JSON sidecar written beside it recording its real
filename, checksum, capture time, EXIF, album membership and any named people.
Copying a date folder carries the descriptions with it. It is reconciled daily,
and Settings shows when it last ran.

To rebuild from the files alone:

```bash
docker exec platen sh -c 'cd /app/server && node dist/tools/restore-from-sidecars.js'
```

That reports what it found and changes nothing. Add `--apply` to write the rows,
and `--verify` to re-hash every file against its recorded checksum first — slow,
but it tells you whether the bytes are still intact as well as still present.

Two caveats. Accounts are not recreated, because a sidecar holds no password:
create the users first with the same email addresses. And face recognition
cannot come back this way — the embeddings are not in the sidecars — so re-run
detection and name the groups again. The tool prints the old names to work from.

---

## Branding

The mark is a P whose bowl closes round a white dot, like a barrel round a lens,
in lavender on the app's dark aurora. Every icon (app, adaptive, themed, splash,
favicon, the Unraid template's) and the Android widget-picker previews are
generated from one set of coordinates in `branding/render.mjs`:

```bash
npm run brand
```

Change the geometry there and regenerate rather than editing the PNGs.

## Licence

MIT. See [LICENSE](LICENSE).

Place names come from [GeoNames](https://www.geonames.org/), under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); see
[server/places](server/places/README.md).

## Releases

Images are published to the GitHub Container Registry by
`.github/workflows/release.yml`:

| Tag | Published when | Use it for |
| --- | --- | --- |
| `latest` | a commit on `main` passes CI | following along; what Unraid checks for updates |
| `sha-<commit>` | the same | going back to one exact build |
| `X.Y.Z`, `X.Y` | a `v*` tag is pushed (`git tag v0.2.0 && git push origin v0.2.0`) | pinning a version |

```bash
docker pull ghcr.io/gideonbuehler/platen:latest
```

Tags never move `latest`, which always follows `main`. Builds are
`linux/amd64` only, which is what Unraid runs.

The package has to be **public** for Unraid to check it without signing in.
GitHub makes new container packages private, so after the first publish go to
your profile → **Packages** → **platen** → **Package settings** → **Change
visibility** → **Public**.
