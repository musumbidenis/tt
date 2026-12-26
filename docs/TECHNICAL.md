# The ARK — Technical Documentation

The ARK (Academic Records Keeper) is the RVNP ICT Department's attendance, marks and POE system. This document is for whoever sets it up, runs it and maintains it.
Describes app **4.27.0**, server (Worker) **7.0.0**, database schema **12**, Drive bridge **1.4.5**.
For day-to-day use of the apps, see the [User Guide](USER-GUIDE.md).

---

## Contents

1. [Architecture](#1-architecture)
2. [Repository layout](#2-repository-layout)
3. [Configuration reference](#3-configuration-reference)
4. [First-time setup](#4-first-time-setup)
5. [Deploying changes](#5-deploying-changes)
6. [Data model](#6-data-model)
7. [Data kept on devices](#7-data-kept-on-devices)
8. [API reference](#8-api-reference)
9. [How the main mechanisms work](#9-how-the-main-mechanisms-work)
10. [Load and free-plan budget](#10-load-and-free-plan-budget)
11. [Local development and testing](#11-local-development-and-testing)
12. [Operations](#12-operations)
13. [Security and privacy](#13-security-and-privacy)
14. [Troubleshooting](#14-troubleshooting)

---

## 1. Architecture

```
 Staff app (index.html)        Student app (student.html)
 Progressive web apps, served by Cloudflare Pages, cached by a service worker; work offline
        │  POST JSON (text/plain)             │
        ▼                                     ▼
 ┌──────────────────────────────────────────────────┐        ┌───────────────────────────────┐
 │ Cloudflare Worker  worker/worker.js              │ nudge  │ Google Apps Script web app    │
 │  • staff sign-in, roles, every app action        ├───────▶│ apps-script/DriveBridge.gs    │
 │  • verifies QR check-ins and signs Drive tickets │◀───────┤  • writes trainers' Sheets    │
 │  • sends Web Push "tickles" to student devices   │  feed  │  • stores POE PDFs in Drive   │
 └──────────────┬───────────────────────────────────┘        └──────────────┬────────────────┘
                │ D1 binding "DB"                                            │ DriveApp / SpreadsheetApp
                ▼                                                            ▼
        Cloudflare D1 (SQLite)                                   School Google Drive
```

| Part | Technology | Hosted on | Cost |
|---|---|---|---|
| Staff and student apps | Plain HTML, CSS and JavaScript (no build step); PouchDB (IndexedDB) on the device | Cloudflare Pages project `ark26` (https://ark26.pages.dev), built from `musumbidenis/tt`, branch `main` | Free |
| Server | Cloudflare Worker (ES module, WebCrypto) | Cloudflare, Workers Builds deploys from `main` | Free plan |
| Database | Cloudflare D1 (SQLite) | Cloudflare | Free plan |
| Drive bridge | Google Apps Script web app | The school Google Workspace (owner **ictpoe@rvnp.ac.ke**) | Free |
| Student notifications | Standard Web Push with VAPID; empty "tickle" messages | Browser vendors' push services | Free |

**Design principles**

- **Offline first.** Every write is saved in the device's IndexedDB and synced later. The server never expires a late arrival: a check-in that syncs months later is verified like one sent the same day.
- **The database is the source of truth; Drive is a mirror.** Google Sheets are rewritten from D1; edits in the sheets are overwritten. Evidence files never pass through the Worker.
- **Stay inside the free plans**: Workers' 10 ms CPU limit and 100,000 requests a day, D1's 5 million rows read and 100,000 written a day, and Apps Script's quotas (20 triggers per script, 6-minute runs).

---

## 2. Repository layout

The git repository is the `app` folder. Everything at its root is published to Cloudflare Pages (https://ark26.pages.dev); only `worker/worker.js` is deployed to Cloudflare, and only `apps-script/DriveBridge.gs` and `apps-script/Groups.gs` (with their manifest) to Apps Script.

| Path | Purpose |
|---|---|
| `index.html` | Staff app page: tabs, dialogs, script loading order. |
| `app.js` | Staff app core: state, PouchDB, sign-in, timetable and register, sync (push and pull), merge, QR lessons, reports, tabs, roles, polling. |
| `admin.js` | **Manage** tab: Home, Approvals, Classes, People and Setup; one table for every list, a page for each record with its history, and the copy kept on the device (9.5b). |
| `classes.js` | Manage, Classes: a new class, units, trainers, students, and what a loading file would change. |
| `poe-staff.js` | **POE** tab: evidence lists, preview (pdf.js), decisions, receiving, By student table. |
| `alerts.js` | **Absences** tab. |
| `simple.js` | The simple look of every staff and student screen: the tabs inside a screen become one row, the same everywhere, and its help text (class `help`) goes behind "?". Choice boxes that open something (the lesson to mark, a class's practicals) become one line with a panel. The real tabs and boxes stay in the page, hidden, and a choice is made on them. Loaded last. |
| `picks.js` | Choosing several rows and acting on them, on every staff list: the tick boxes, the box beside the count, the bar at the bottom, the question, the progress, what failed and Undo. Each screen calls `Picks.on(key, {...})` with its rows and actions; the server calls stay in the screen. The top of the file says what a list gives it. |
| `finder.js` | Search, filters and order on every list, staff and student: one box, a coloured line of the list's status with small labels, and above the list its count, **Clear** and the order. `LISTS` names each list's real controls, which stay in the page, hidden; a choice is made on them, so the screens themselves only read their own controls. `simple.js` refreshes it. |
| `marks.js` | **Reports → Marks**: lifetime marksheet per class and unit, offline edits, locked cells, Excel export. |
| `report.js` | `TermReport`: builds the term register (12 weeks × 3 cells, hours, %), the strip and sheet views, the printable register and export data. |
| `tables.js` | `Tables`: `grid()`, the one table every list is drawn with (it fits the room it has, by container width), and shared paging, sorting, windows, Excel and PDF export. |
| `xlsx.js` | Excel reading and writing on JSZip: the class register and marksheet templates, and plain one-sheet workbooks. |
| `imports.js` | Reads the loading workbook and the MIS class register PDFs (pdf.js), Excel and CSV class lists. |
| `student.html`, `student.js` | Student app: device registration, QR ID, lesson QR scanning, check-ins, Submissions, My attendance. |
| `poe-student.js` | Student POE: document scanning, drafts, PDF making, uploads, notification switch. |
| `scanner.js` | Page detection, perspective correction, the "document" filter, PDF assembly. |
| `sw.js` | Service worker: precaches every app file under the `CACHE` name; `push` and `notificationclick` handlers. |
| `config.js` | Where both apps find the server, and the Google sign-in ID (see [3.1](#31-configjs)). |
| `tools.js` | **Tools** tab: a trainer's plans, CATs and practicals, the generated cover pages, approval, the office's view (see [9.6e](#96e-tools-plans-and-papers-from-478-server-7390-bridge-1160)). |
| `google.js` | Google sign-in and Drive for both apps: sign-in, folders, resumable upload, sharing, metadata, download. |
| `styles.css` | All styling, light and dark. |
| `design-notes.js` | Developer overlay loaded only with `?notes=1`. |
| `manifest.webmanifest`, `manifest-student.webmanifest` | Install metadata for the two apps. |
| `templates/` | `class-register.xlsx` and `marksheet.xlsx`, RVNP's official layouts. |
| `vendor/` | PouchDB, jsQR, qrcode, JSZip, pdf.js (`vendor/pdfjs/`, loaded only when a PDF is read or previewed, and not cached for offline use) and pdf-lib (`vendor/pdf-lib/`, loaded the first time a cover page is made). |
| `icons/`, `fonts/` | Crest, app icons, Lexend and Source Sans 3 (OFL). |
| `worker/worker.js` | The whole server. |
| `worker/dev.js`, `worker/wrangler.test.toml` | Local test harness only (helper endpoints); never deployed. |
| `wrangler.toml` | Cloudflare deploy configuration for Workers Builds. |
| `apps-script/DriveBridge.gs`, `apps-script/appsscript.json` | The Drive bridge and its manifest. |
| `apps-script/Groups.gs` | Google Groups for class and staff email, made and kept by the bridge (1.4.3: `testGroups()` only, [4.6](#46-email-groups-from-bridge-143)). |
| `apps-script/clasp-init.sh`, `.clasp.json.example`, `.claspignore` | Pushing the bridge with clasp. |
| `apps-script/Code.gs` | The retired Google Sheet backend. Kept for reference; **never** push it to the bridge project. |
| `_redirects` | For Cloudflare Pages: serves `/index.html` and `/student.html` without redirecting (a redirected page breaks the service worker). The student app is linked as `/student`, which Pages, GitHub Pages and the demo Worker all serve. |
| `welcome.html` | The public landing page (not part of either app; not cached for offline use). |
| `wrangler.demo.toml`, `worker/demo.js`, `.assetsignore`, `demo/` (with `demo-day.html`, the paired-demo handout) | The demo copy (see [5.4](#54-the-demo-copy)): its Worker configuration, the wrapper that also serves the apps, the list of files it does not serve, and the set-up and reset script. |
| `loadtest/` | Load-testing tools and results (see [10](#10-load-and-free-plan-budget)). |
| `sample-data/` | Example CSVs. |

The browser test suite lives **outside** the repository, in `../dev-tests` (see [11.3](#113-browser-tests)).

---

## 3. Configuration reference

### 3.1 `config.js`

```js
window.ATTENDANCE_CONFIG = {
  serverUrl: 'https://rvnp-attendance.ictpoe.workers.dev/',  // the Worker
  sheetsUrl: 'https://script.google.com/macros/s/…/exec',      // retired Google Sheet backend, used only if serverUrl is empty
  vapidPublicKey: '',                                         // student notifications; empty = the switch is not offered
  googleClientId: '…apps.googleusercontent.com',              // Google sign-in; empty = evidence goes through the Drive bridge
  googleDomain: 'rvnp.ac.ke',                                 // only accounts at this domain may sign in
};
```

None of these is secret. A student link can also carry the server address as `student.html#u=<encoded Worker URL>`.

### 3.2 Worker secrets and variables

Set in Cloudflare → the Worker → **Settings → Variables and Secrets**. They survive every deploy (`keep_vars = true` in `wrangler.toml`).

| Name | Type | Required | Purpose |
|---|---|---|---|
| `DB` | D1 binding | Yes | The `rvnp-attendance` database (Settings → **Bindings**). |
| `ADMIN_PIN` | Secret | Yes, for the first sign-in | Creates the `MIS` account the first time someone signs in with staff code `MIS` on an empty database. |
| `BRIDGE_SECRET` | Secret | For Google Drive | The shared secret printed by the bridge's `setup()`. Signs nudges, tickets and the bridge's own calls. |
| `VAPID_PRIVATE_KEY` | Secret | For notifications | The VAPID private key: the bare `d` value, or a whole JWK `{"kty":"EC","crv":"P-256","d":…,"x":…,"y":…}`. |
| `VAPID_PUBLIC_KEY` | Text | With a bare private key | The VAPID public key, same as `config.js`. Not needed when `VAPID_PRIVATE_KEY` is a full JWK. |
| `GOOGLE_DOMAIN` | Text (in `wrangler.toml`) | With Google sign-in | Only accounts at this domain may connect (staff) or own evidence files (students). |
| `GOOGLE_CLIENT_SECRET` | Secret | With Google sign-in | The client secret of the app's OAuth web client, so staff connect Google once. Also needed for the office to open papers in Tools. |
| `VAPID_SUBJECT` | Secret | For notifications | A contact for push services, for example `mailto:ict@rvnp.ac.ke`. |

### 3.3 `wrangler.toml`

```toml
name = "rvnp-attendance"
main = "worker/worker.js"
compatibility_date = "2025-09-01"
keep_vars = true
[placement]
mode = "smart"             # run next to the database
[[d1_databases]]
binding = "DB"
database_name = "rvnp-attendance"
database_id = "44a79960-ce61-4cc0-afeb-d915fcbe0ecf"
```

### 3.4 Drive bridge settings

**Script Properties** (Apps Script → Project Settings):

| Property | Value |
|---|---|
| `WORKER_URL` | The Worker address. |
| `TRAINERS_FOLDER_ID` | The Drive folder holding one folder per trainer. |
| `POE_FOLDER_ID` | The Drive folder for evidence. |
| `WEB_APP_URL` | Optional: the web app's `/exec` address, if the detected one is ever wrong. |
| `SECRET` | Created by `setup()`; must equal the Worker's `BRIDGE_SECRET`. |
| `GROUPS_CUSTOMER` | The college's Google customer ID (`customers/C0…`), read from the `ark-probe` group by `testGroups()`, or typed in. |
| `GROUPS_PROBE` | Optional: a hand-made group to read the customer ID from (default `ark-probe@<domain>`). |
| `GROUPS_TEST_MEMBER` | Optional: who `testGroups()` adds and removes (default `musumbidenis@<domain>`). |

The bridge also keeps its own working state in Script Properties (`CURSOR`, `PENDING`, `SHEETS`, `MATCHED`, `TRAINERS`, `INDEX_ID`, `NUDGE_*`, `GROUPS_TEST_RESULT`).

**`appsscript.json`** fixes the time zone (`Africa/Nairobi`), the V8 runtime and the web app access: `executeAs: USER_DEPLOYING`, `access: ANYONE_ANONYMOUS`. From 1.4.3 the OAuth scopes are **listed** (`oauthScopes`), because the group scopes cannot be inferred: Drive, Sheets, external requests, triggers, sending email, the account's email address, `cloud-identity.groups`, `apps.groups.settings` and `admin.directory.user.readonly` (to read the college's customer ID from the account's own directory entry). A listed set replaces inference, so **a new Apps Script service needs its scope added here**, or the bridge stops with an authorisation error. A changed list needs ictpoe to run any function once in the editor and approve.

**Live deployment**: the app and Worker use the web app deployment `AKfycbxRXcPpCld18nabbd31QOFOKDdm7_uY4_8DIEVeZBmhY2y2i9nIe5oNIfn12GdAmkr7`. Always update this deployment in place so its address never changes.

### 3.5 Version numbers

Bump these with every release:

| Where | Constant | Why |
|---|---|---|
| `app.js` | `APP_VERSION` | Shown under Profile; identifies the build. |
| `sw.js` | `CACHE` (`rvnp-attendance-vX.Y.Z`) | **Required** for devices to fetch new files: a new cache name installs a new service worker. |
| `worker/worker.js` | `VERSION` | Reported by `?action=ping`. |
| `worker/worker.js` | `SCHEMA_VERSION` | Bump whenever `SCHEMA`, `MIGRATIONS` or `DATA_MIGRATIONS` change, so they run once. |
| `apps-script/DriveBridge.gs` | `BRIDGE_VERSION` | Reported by the bridge's GET and in Manage → Setup → Google Drive. |

---

## 4. First-time setup

### 4.1 Cloudflare: database and Worker (about 10 minutes)

1. Sign up at https://dash.cloudflare.com/sign-up (free plan).
2. **Storage & Databases → D1 SQL Database → Create Database**, named `rvnp-attendance`.
3. **Workers & Pages → Create application → Start with Hello World!**, named `rvnp-attendance`, **Deploy**.
4. **Edit code**, replace everything with `worker/worker.js`, **Deploy** (or connect Workers Builds, step 8).
5. **Bindings → Add binding → D1 database**: variable `DB`, database `rvnp-attendance`.
6. **Settings → Variables and Secrets → Add**: Secret `ADMIN_PIN`, a 6-digit PIN.
7. Open `https://rvnp-attendance.<subdomain>.workers.dev/?action=ping`. You should see `{"ok":true,"version":"6.5.1",…}`. Put the address in `config.js` as `serverUrl`.
8. Recommended:
   - **Settings → General → Placement → Smart**, so the Worker runs next to the database.
   - **Workers Builds**: put the D1 database ID in `wrangler.toml`, then **Settings → Builds → Connect** → GitHub → `tt`, branch `main`, build command empty, deploy command `npx wrangler deploy`, root directory `/`. Every push then deploys the Worker in a minute or two.

The tables create themselves on the first request. Sign in to the staff app with staff code **`MIS`** and the `ADMIN_PIN`, then choose your own PIN.

### 4.2 Cloudflare Pages

Cloudflare dashboard → **Workers & Pages → Create application → Pages → Connect to Git** → the repository, production branch `main`, framework preset **None**, no build command, build output directory `/`. The project is `ark26`, so the apps are at `https://ark26.pages.dev/` (staff) and `https://ark26.pages.dev/student` (students); every push to `main` publishes within about a minute. `_redirects` stops Pages redirecting `index.html` and `student.html`, which would break offline use. Other pages get Pages' short addresses (`/welcome`, `/demo/demo-day`). The old GitHub Pages copy (`https://musumbidenis.github.io/tt/`) can stay switched on while people move over; each address keeps its own data on a device.

### 4.3 Google Drive bridge (about 10 minutes)

Use the school Workspace account that owns the folders (**ictpoe@rvnp.ac.ke**).

1. In Drive, create a **Trainers** folder and a **POE** folder; copy their IDs (the part of the address after `/folders/`). Trainer folders inside Trainers are created automatically from bridge 1.3.0.
2. https://script.google.com → **New project** → paste `apps-script/DriveBridge.gs` (or push it with clasp, [5.3](#53-the-drive-bridge)).
3. Add the Script Properties `WORKER_URL`, `TRAINERS_FOLDER_ID` and `POE_FOLDER_ID`.
4. Run **`setup`** once and allow access. The log shows the **SECRET**. `setup()` also installs a single hourly `sync` trigger.
5. In Cloudflare add the Secret `BRIDGE_SECRET` with that value.
6. **Deploy → New deployment → Web app**: Execute as **Me**, Who has access **Anyone**. If *Anyone* is missing, the Workspace administrator must allow sharing outside the domain for Drive and Apps Script; students upload without a Google sign-in, but every upload and preview still needs a ticket signed by the Worker.
7. Within minutes **Manage → Setup → Google Drive** shows *Connected*.

### 4.4 Student notifications (optional, about 5 minutes)

1. `npx web-push generate-vapid-keys` on any computer with Node.js.
2. Public key → `config.js` `vapidPublicKey`; bump `APP_VERSION` and `CACHE`; commit and push.
3. Cloudflare: Secret `VAPID_PRIVATE_KEY` (the private key), Secret `VAPID_SUBJECT` (`mailto:…`), Text `VAPID_PUBLIC_KEY` (the public key).
4. `?action=ping` now reports `"push":true`.

Never commit the private key. If it is exposed, make a new pair and repeat steps 2 and 3; students simply turn the switch on again.

### 4.5 Google sign-in (evidence in students' own Drive, about 10 minutes)

As ictpoe@rvnp.ac.ke, at console.cloud.google.com:

1. Create a project (for example `the-ark`) and enable the **Google Drive API** and the **Google Sheets API**.
2. **OAuth consent screen**: User type **Internal**, app name **The ARK**. Internal apps are limited to the college's accounts and need no Google verification, even for `drive.readonly`.
3. **Credentials → Create OAuth client ID → Web application**, Authorised JavaScript origins: `https://ark26.pages.dev`, `https://rvnp-attendance-demo.ictpoe.workers.dev` (and `https://musumbidenis.github.io` while the old address is in use).
4. Put the client ID in `config.js` (`googleClientId`) and in `wrangler.demo.toml` (`GOOGLE_CLIENT_ID`); `GOOGLE_DOMAIN` is in both `wrangler.toml` files. Bump `APP_VERSION` and `CACHE`, commit and push.
5. In the app, the MIS Officer sets the **Backup account** in Manage → Setup → Google Drive, and every trainer, HOD and MIS Officer connects Google in Profile.

The client ID is not secret. With it empty, students send evidence through the Drive bridge as before.

### 4.6 Email groups (from bridge 1.4.3)

The bridge makes and keeps Google Groups (one per class, all trainers, class reps, coordinators, panels) through the **Cloud Identity Groups API**, as ictpoe. ictpoe needs no admin role: whoever creates a group owns it, and an owner adds and removes members. One email to a group counts as one recipient of the account's daily email allowance.

1. In the Google Cloud project of step 4.5 (number `945611933983`), **APIs & Services → Library**: enable the **Cloud Identity API**, the **Groups Settings API** (posting and privacy settings) and the **Google Drive API** (the bridge's REST calls now run in this project).
2. OAuth consent screen: user type **Internal** (an External app in Testing signs the bridge out every 7 days).
3. https://script.google.com as ictpoe → the bridge → **Project Settings → Google Cloud Platform (GCP) Project → Change project** → `945611933983`. Run `setup` once and approve.
4. Push the bridge ([5.3](#53-the-drive-bridge)), open the editor, choose **testGroups** and **Run**; approve the new permissions. It makes `ark-test@<domain>`, sets owners-only posting, adds and removes `GROUPS_TEST_MEMBER`, emails the group once, deletes it, and logs each step (also kept in `GROUPS_TEST_RESULT`).

Every new group needs the college's customer ID, which an ordinary account cannot read directly (its directory entry leaves it out, and Google refuses `customers/my_customer`). Create one group by hand at groups.google.com as ictpoe, `ark-probe@<domain>` (or name another in `GROUPS_PROBE`): the bridge reads the ID from that group's record and keeps it in `GROUPS_CUSTOMER`. The Google admin can also give the ID (Admin console → Account → Account settings) to type in.

---

## 5. Deploying changes

### 5.1 The apps

1. Change the files; bump `APP_VERSION` in `app.js` and `CACHE` in `sw.js`.
2. If you add a file the apps load, add it to `ASSETS` in `sw.js`, or it will not work offline.
3. Commit and `git push` to `main`. Cloudflare Pages publishes within about a minute.
4. Devices pick up the new version the next time the app opens online: the new service worker installs, precaches every file, takes over, and the page reloads once.

### 5.2 The Worker

Pushing to `main` deploys `worker/worker.js` through Workers Builds (the build log is under the Worker's **Deployments**). Without Workers Builds, paste the file into **Edit code** and **Deploy**. Secrets, variables and data are not touched.

Schema changes are applied on the first request after deploy:

- `SCHEMA` holds `CREATE TABLE/INDEX IF NOT EXISTS` statements, run with `DB.exec` (one statement per line).
- `MIGRATIONS` holds `ALTER TABLE … ADD COLUMN` statements; each runs in `try/catch` (an existing column is not an error).
- `DATA_MIGRATIONS` holds one-statement data moves run with `prepare().run()` (multi-line allowed), written to be safe to run twice.
- `meta.schema` records `SCHEMA_VERSION`; the steps run only when it differs.

### 5.3 The Drive bridge

With clasp (preferred). Once per computer:

```
bash apps-script/clasp-init.sh <script id or editor address>    # writes .clasp.json (git-ignored)
npx @google/clasp@3.4.1 login                                    # sign in as ictpoe@rvnp.ac.ke
```

The Apps Script API must be on for that account: https://script.google.com/home/usersettings.

Each release:

```
npx @google/clasp@3.4.1 show-file-status        # expect only appsscript.json, DriveBridge.gs and Groups.gs
npx @google/clasp@3.4.1 push -f                  # replaces the project's files
npx @google/clasp@3.4.1 create-deployment -i AKfycbxRXcPpCld18nabbd31QOFOKDdm7_uY4_8DIEVeZBmhY2y2i9nIe5oNIfn12GdAmkr7 -d "Drive bridge X.Y.Z"
```

Then check the live address returns the new `BRIDGE_VERSION`:

```
curl -sL "https://script.google.com/macros/s/<deployment id>/exec"     # {"ok":true,"bridge":"X.Y.Z"}
```

Notes:
- `push` replaces the **whole** project. `.claspignore` is an allow-list (`appsscript.json`, `DriveBridge.gs`, `Groups.gs`) so the old `Code.gs` is never sent. If unsure what is live, pull into a scratch folder first (a `.clasp.json` there with `"rootDir": "."`, then `clasp pull`).
- `push` alone changes nothing for users: the web app serves the deployed version until `create-deployment -i` points the existing deployment at a new one.
- The web app runs as whoever deploys it (`USER_DEPLOYING`), so deploy as the folder owner.
- Run `setup()` again only when a release changes the triggers; it keeps the existing SECRET.

By hand: paste the file, Save, **Deploy → Manage deployments → Edit → Version: New version → Deploy**.

### 5.4 The demo copy

A second Worker, `rvnp-attendance-demo`, with its own D1 database `rvnp-demo`, runs the same code with invented data for training (`demo/README.md` lists what is in it).

- **One Worker serves everything.** `worker/demo.js` wraps `worker/worker.js`: `/exec` is the server, `/config.js` is generated so the apps use that same address (and adds the orange DEMO tag), and every other path is the apps' files from Workers static assets (`[assets]` in `wrangler.demo.toml`, `run_worker_first`, `html_handling = "none"` so `student.html` is not redirected, which would break the service worker). `.assetsignore` keeps the server code, docs and scripts out.
- **Separate on devices.** Being a different origin from the real apps (Cloudflare Pages), the demo apps have their own IndexedDB, `localStorage` and service worker, so a phone can hold both without mixing them.
- **It previews the `demo` branch.** New work goes to the `demo` branch and is tried on the demo; merging `demo` into `main` puts it live. Every push to `demo` deploys itself through Workers Builds. The connection (to set it up again if it is ever lost): Cloudflare → **Workers & Pages → `rvnp-attendance-demo` → Settings → Builds → Connect** → GitHub → `tt`, production branch `demo`, builds for other branches off, build command empty, deploy command `python3 demo/demo.py deploy`, root directory `/`. To deploy by hand instead, run `python demo/demo.py deploy` from the `demo` branch (signed in with `npx wrangler login`).
- **Do not preview on Cloudflare Pages.** A Pages preview of a branch uses `config.js`, so it would read and write the **live** database. Leave branch previews off for `ark26`, and branch builds off for the live Worker `rvnp-attendance`.
- **Reset** (`python demo/demo.py reset --pin … --mis-pin …`) deletes every row of every table named in `worker.js` except the `schema` and `auth_secret` meta keys (a warm Worker caches both), inserts the staff with salted PIN hashes (`sha256(salt|pin)`) and a new `pin_version` so earlier sign-ins stop working, then fills term, loading, class lists, registers, marks, a sign-off and a student request through the normal API.
- **Copy the live data** (`python demo/demo.py copy-live`): exports the live database (read only), leaves out sign-in keys, Google tokens, phones, push addresses and bridge settings, signs approvals again with the demo's own key, and writes the rest to `rvnp-demo`. The demo then holds real personal data until the next `reset`; see `demo/README.md`.
- **No Drive bridge, no notifications** unless `BRIDGE_SECRET` (and a separate bridge) or the VAPID secrets are added to this Worker. Never point it at the real bridge.
- **Trying it on this computer:** `npx wrangler dev --config wrangler.demo.toml` watches the whole repository and reloads on its own `.wrangler` writes; use a copy of the configuration in a temporary folder with absolute `main` and `directory` paths, then `python demo/demo.py reset --local --toml <that copy> --url http://127.0.0.1:8787 …`.

---

## 6. Data model

### 6.1 D1 tables

| Table | Key | Holds |
|---|---|---|
| `meta` | `key` | Settings and markers: `schema`, `auth_secret`, `roster_v` (roster version), `last_change`, `drive_url`, `drive_report`, `drive_nudged_at`, `default_pin` (salted hash), `absence_limit`, `pub_classes` (cached student class list), `fold_at`. |
| `staff` | `code` | Accounts: name, roles (`TRAINER`, `HOD`, `MIS`, `IAO` Internal Assessment Officer, `EAO` External Assessment Officer), responsibility, `active`, `pin_hash` + `pin_salt` (SHA-256), `pin_version`, `must_change`, `late_pct`, `excused_pct`, `drive_folder`, `ends_on` (an account that stops working after this date). |
| `panels` | `id` | Verification panels: term, name, `chair`, `members` (JSON staff codes), `status` (`draft`, `approved`, `returned`), HOD note and decision. |
| `verifications` | `id` | One class-unit given to a panel member: `verifier`, `external`, `population`, `risk`, `size`, `seed`, `sample` (JSON admission numbers, lower case), `reasons`, `round` (1, 2 doubled, 3 everyone), `status` (`open`, `submitted`, `signed`), `result`, `actions`, trainer `response`, signature, external result, `log`. |
| `verify_checks` | `verification_id, adm_no, who` | The checks per sampled student, `who` = `internal` or `external`: valid, authentic, current, sufficient, `agree`, comment. |
| `login_fails` | `code` | Wrong-PIN counter and lock-until time. |
| `terms` | `id` | Name, duration, start date, breaks, `status` (one `active`), `cat_weeks` (not used from 4.83), `series`, `lesson_hours`. |
| `classes` | `code` | Streams, `mis_class` (the MIS class list they belong to), `status` (`archived` or empty), `archived_at`, `archived_by`. |
| `units` | `class_code, code` | Units per class (used only when there is no loading). |
| `loading` | `term_id, class_code, unit_code` | Who teaches what each term: trainer, lessons and hours per week; `v` counts the changes to the row, `by_hand` marks one set in the app and `by_name` who set it (from schema 35); `joint` names the classes taught this unit together (from a comma code). |
| `taught` | `id` | Who taught a unit, and from when (from schema 35). Written each time a trainer is set; never removed when the trainer changes. It gives earlier trainers their registers to read. |
| `saves` | `id` | The number of each save that has been done, with its answer, so a repeated save gets the same answer and is not done twice (from schema 35). |
| `roster_log` | `v` | Which classes each change touched, so a device downloads only those (from schema 35). |
| `unit_list` | `code` | One row per loading unit code (from schema 33): name, `type` (`TP` theory and practical, `PO` practical and oral, `T` theory only, empty = not set), who set it. |
| `unit_courses` | `code, course` | The unit in one course and level (`DICT`, `L6ICT`, read from the class code): `type` (empty = the unit's own), `cdacc_code`. |
| `trainees` | `adm_no` | Official class lists: name, `class_code` (stream), `status`, `mis_class`, `reg_code` (CDACC). |
| `requests` | `id` | Students added by trainers and the MIS Officer's decision (`pending`, `approved`, `rejected`, `merged` with `merged_into`). |
| `sessions` | `id` | One row per register: date, class, unit, period, trainer, counts and %, `term_id`, `week`, `kind` (`lesson`, `cat`, `extra`), `slots` (2 = double), `synced_at`, and `data` (the whole register as JSON, including every student's mark and its time). |
| `checkins` | `session_id, adm_no, device_id` | Student QR check-ins: window, code, `status` (`pending`, `accepted`, `rejected`), reason. |
| `devices` | `device_id` | Which device belongs to which student. |
| `signoffs` | `id` (`term|class|unit`) | Term registers submitted to the HOD and decisions. |
| `audit` | autoincrement | Who changed what in Manage; read by the `history` action. Index `audit_action (action, id)` from schema 34. |
| `evidence` | `id` | POE submissions: student, class, unit, item, version, Drive `file_id`, size, pages, `status`, decision, comment, `received_at`, `seen_at`; `source` (`drive` = in the student's own Drive, else the bridge), `owner_email`, `md5` and `modified_at` when sent, `shared` (JSON list of addresses given view access), `changed_at` (a trainer's device found a different fingerprint). `staff.email` and `trainees.email` are the connected Google accounts. |
| `tools` | `id` (`term|trainer|unitKey|kind|part|week`) | An uploaded plan or paper: classes, cover details and files (JSON: class, Drive file ID, md5, backup copy), `version`. |
| `tool_checks` | `id` (`term|trainer|unitKey|kind`) | Approval of a CAT or practical: `sent`, `approved` or `returned`, note, who and when. |
| `unit_marks` | `class_code, unit_code, adm_no` | **Lifetime** marksheet rows: `cat1–3`, `prac1–3`, and `meta` JSON recording for each cell the term, staff code and time it was entered. |
| `marks` | `term_id, class_code, unit_code, adm_no` | Pre-6.0 per-term marks. No longer written; copied into `unit_marks` by a data migration. |
| `unlocks` | `term_id, class_code, unit_code` | Ended-term class-units the HOD or MIS Officer reopened, with `until`. |
| `push_subs` | `endpoint` | Student devices that turned notifications on (browser push address only). |

### 6.2 The register document

A register is identified by `session:<date>:<classCode>:<unitCode>:<period>[:<kind>]`, for example `session:2026-10-07:ICT L6CS-25SA:FOP:L1`. Periods are `L1`–`L6`, and `L7` for the lunch slot (CAT and extra attendance only).

What the app sends (`push`) and stores in `sessions.data`:

```json
{
  "sessionId": "session:2026-10-07:ICT L6CS-25SA:FOP:L1",
  "date": "2026-10-07", "classCode": "ICT L6CS-25SA", "unitCode": "FOP", "unitName": "Fundamentals of Programming",
  "period": "Lesson 1 · 7.30–9.00", "kind": "lesson", "slots": 1, "title": "",
  "trainerId": "ICT020", "trainerName": "ICT MUSUMBI .D", "deviceId": "…",
  "termId": "2026-T3", "week": 5, "notes": "", "createdAt": "…", "updatedAt": "…",
  "counts": { "P": 18, "A": 2, "L": 0, "E": 0 },
  "marks": [{ "admNo": "L6CS/25S/304001", "name": "…", "status": "Present", "explicit": true, "at": "2026-10-07T05:12:44Z" }],
  "editLog": [], "viaQr": {}, "qr": { "secret": "…", "intervals": [[…]] }
}
```

---

## 7. Data kept on devices

### 7.1 Staff app

PouchDB database `rvnp_attendance` (IndexedDB):

| Document | Holds |
|---|---|
| `session:…` | Registers (see [6.2](#62-the-register-document)); on the device, marks are a map `admNo → P/A/L/E` with `marksAt`, `explicit` and `names`. |
| `class:…`, `unit:…`, `trainee:…` | The downloaded roster. |
| `addreq:…` | Students this device added, until decided. |
| `_local/settings` | Personal settings: Late/Excused shares, lock hours, default status, minimum %, repeating slots, register sort. |
| `_local/auth` | Sign-in token and staff record. |
| `_local/meta` | Term, weeks, pending and rejected students, aliases, staff percentages, all terms, unlocks, archived classes. |
| `_local/syncLog`, `_local/sheetsSync` | When things were last sent, and which register revisions the server already has (per server address). |
| `_local/pullLog` | Cursor of registers already brought down from the trainer's other devices (per server and staff code). |
| `_local/marks:unit:<class>|<unit>`, `_local/marksIndex` | Marksheets and the list of marksheets with unsent rows. |
| `_local/report:…` | The last server copy of each report, for offline viewing. |

Caches: `rvnp-attendance-vX.Y.Z` (the app files, replaced by each new version) and `rvnp-poe-files` (the last 60 evidence files opened, kept across app updates).

### 7.2 Student app

PouchDB database `rvnp_student`: check-ins, evidence drafts and saved PDFs (`ev:…`), and `_local` documents for the device ID, profile, settings, the units list (`poeUnits`), evidence statuses (`poeMine`) and **My attendance** (`myAttendance`). The device ID, profile and unsent check-ins are also copied to `localStorage` and restored if IndexedDB is lost. Cache `rvnp-push` holds what the service worker needs to fetch notices.

---

## 8. API reference

### 8.1 Conventions

- **Endpoint**: the Worker address. CORS allows any origin.
- **GET** `?action=…` for public reads; **POST** with a JSON body sent as `Content-Type: text/plain;charset=utf-8` (a "simple" request, so there is no preflight).
- Staff requests carry `auth`: the token returned by `login`.
- Every response is JSON with `ok: true|false`. Failures carry `error` (a plain sentence) and may carry `authError: true` (sign in again) or `mustChange: true` (choose a new PIN first).

### 8.2 Public

| Request | Purpose |
|---|---|
| `GET ?action=ping` | `{ok, version, server, time, push}` |
| `GET ?action=classes` | Class groups for the student set-up list (cached until the roster changes). |
| `GET ?action=classlist&class=<group>` | Names in one class group. |
| `GET ?action=staffsearch&q=<3+ letters>` | The sign-in screen's name search: at most 8 active staff, name and code only. Public, so it never lists everyone. |
| `GET ?action=units&class=<class>` | Every unit the class has had in any term (`current` marks this term's), evidence items, whether Drive and notifications are ready. |
| `POST {action:"login", staff, pin}` | Returns `{token, staff, mustChange}`. |
| `POST {action:"register", …}` | Ties a student device to a student. |
| `POST {action:"checkin", checkins:[…]}` | Student QR check-ins; each is accepted, rejected or left pending. |

### 8.3 Student device actions

Checked against the device's registration (`deviceId` + `admNo`).

| Action | Purpose |
|---|---|
| `myAttendance` | Every lesson of the student's class with their mark (accepted QR check-ins count as Present). |
| `poeTicket` | A signed upload ticket for one item, with the next version number and file name. |
| `poeDone` | Records an upload the bridge has signed. |
| `poeMine` | The student's evidence and statuses; for files in the student's Drive, `share` lists who should have view access but has not been given it yet. |
| `poeDrivePlan` | Before saving to the student's Drive: file name, version, folder names, description and who to share with, plus a plan signed with the database's key. |
| `poeDriveDone` | Records a file in the student's Drive. The Worker reads the file from Google with the student's access token (used once, not stored): PDF, not in the bin, owned by a college account, at most 20 MB; it stores the md5 and owner. |
| `poeShared` | The device shared a file with more people; they are added to `shared`. |
| `pushSubscribe`, `pushUnsubscribe` | Notification addresses (at most 4 per student). |
| `notices` | Decisions the student has not been told about; marks them seen. |

### 8.4 Staff actions

`Any` means any signed-in staff member; access to particular classes is then checked inside the action.

| Action | Roles | Purpose |
|---|---|---|
| `setPin` | Any | Choose a new PIN; returns a new token. |
| `me` | Any | The signed-in staff record. |
| `roster` | Any | Term, weeks, units (loading), classes, trainees, pending/rejected/merged students, staff percentages, all terms, unlocks, archived classes (MIS), and for a trainer `streamMates` (admission number, name and class of the active students in the other streams of the classes they teach). Pass `version` to get `{unchanged:true}` cheaply; with `parts:1` as well, `partial` lists the classes that changed and only their units and students are sent (from 7.46.0). `before` on a unit lists its earlier trainers; `ended` holds units taken off a class that were taught this term. |
| `pulse` | Any | The last-change marker (live polling). |
| `push` | Trainer, HOD | Up to 50 registers. Each result is `added`, `updated`, `merged` (with the merged register), or `locked`. |
| `mySessions` | Trainer, HOD | The trainer's registers from the server, 120 at a time, from a `{at, id}` cursor. |
| `checkins` | Trainer, HOD | Accepted check-ins for given registers. |
| `addStudents` | Trainer, HOD | Students added while marking (pending). |
| `mySettings` | Any | Late and Excused shares. |
| `report` | Any | One class-unit's term register: lessons with final marks, weeks, sign-off; `termId` for an earlier term, with `ended` and `unlocked`. |
| `termUnits` | Any | The loading of a term (own units for trainers, all for HOD/MIS). |
| `submitSignoff` | Trainer, HOD | Submit a term register to the HOD. |
| `signoffs` | Any | Submitted registers (own for trainers); `termId` optional. |
| `decideSignoff` | HOD | Approve or return. |
| `overview` | HOD, MIS | Lessons marked against due, per class-unit; `termId` optional. |
| `unlock`, `relock` | HOD, MIS | Reopen an ended term's class-unit for `days` (1–60, default 7), or close it again. |
| `absences` | HOD, MIS | Student-units with more than `limit` lessons missed; `termId` optional. |
| `setAbsenceLimit` | HOD, MIS | The shared limit. |
| `saveTerm` | MIS | Create or update the term (`lessonHours`, `catWeeks`, `series`, breaks). A new code closes the old term. |
| `classData` | HOD, MIS | Staff who can teach, and the unit list with the courses that take each unit. |
| `classSave` | HOD, MIS | A new class, or more units and students for one, in one transaction. A student in another class is refused (`elsewhere`) unless sent with `from`. |
| `allocate` | HOD, MIS | Change one class unit: trainer, lessons, taught together, or remove it. Needs its `v`; a stale one gets `conflict` and `now`. |
| `unitPeople` | HOD, MIS | Who has taught a class unit, and how many registers each saved. |
| `trainerAdd` | HOD, MIS | A trainer's account with no PIN. |
| `uploadLoading` | MIS | Compare the term's loading with a file (`dryRun`), or save only the differences, and create staff accounts. Removes only what is in `remove`. Creates a class for every class code it is sent, so the app leaves out other departments' rows (class code's first word differs from the workbook's main one) unless the MIS Officer ticks them. |
| `importClassList` | MIS | Apply (or preview with `dryRun`) one MIS class register across its streams. |
| `students`, `updateStudent` | MIS (HOD reads) | A class group's students; move, withdraw or restore one. |
| `phones`, `resetPhone` | HOD, MIS | Students with a registered device (archived classes left out); `resetPhone` deletes the student's `devices` row(s) and their device's `push_subs`, and is audited. |
| `requests`, `decideRequest` | MIS (HOD reads; HOD decides moves between streams of one class, not merges) | Students added by trainers; approve, merge or reject. |
| `staff`, `updateStaff` | MIS | Staff list (with whether a first-time PIN is set); roles, switch on/off, `resetPin` (one-off PIN or `toDefault`), Drive folder. |
| `unitsList`, `saveUnits` | HOD, MIS | The units with their type and CDACC codes, and what is suggested; `saveUnits` takes `units: [{ code, type }]` and `courses: [{ code, course, type?, cdacc? }]`. |
| `setDefaultPin` | MIS | Set or remove the first-time PIN. |
| `importRegCodes` | MIS | CDACC registration codes by admission number. |
| `archiveClasses`, `classExport`, `deleteClasses` | MIS | Archive or restore classes; everything about them as JSON; delete archived classes (needs the typed name). |
| `poeList`, `poeView` | Any | Evidence lists (with `marks`: the unit marksheet rows of those students, `{ c, u, a, cat1 … prac3 }`, from `unit_marks`); for a preview, a signed ticket for the bridge, or for a file in a student's Drive its file ID and md5 (the trainer's device opens it with their own Google sign-in). |
| `poeChanged` | Any who may view | The device found a different md5 in the student's Drive: sets `changed_at` and audits it. |
| `setGoogle` | Any | Connect (checked with Google's userinfo, college domain only) or clear the staff member's Google address. |
| `setArchiveEmail` | MIS | The backup account every student file is shared with, and its space in GB (`quotaGb`). |
| `backupStatus`, `setBackup` | HOD, MIS | Backup plan (`repeat` off/daily/weekly/monthly, `hour`), last report, storage level (`ok`, `warn` from 80%, `full` from 95%), documents waiting, ones given up on; `setBackup` also takes `now` (back up now) and `retry`. |
| `poeDecide` | Trainer, HOD | Approve or return (sends a notification). |
| `poeReceive` | MIS | Kept for older devices; the app no longer has a received step (4.27). |
| `verifyData` | Any | Panels, verifications and checks this person may see (the office sees all; members their panels; verifiers, trainers and external officers their own), with the staff and loading to choose from. |
| `savePanel`, `decidePanel` | MIS, IAO / HOD | Draft or change a panel (back to the HOD); approve or return it with a note. |
| `assignVerification`, `setExternal` | MIS, IAO | Give a class-unit to a member (not its trainer) and draw the sample; choose the external officer. |
| `redrawSample` | HOD | Draw an open sample again (reason logged; panel checks cleared). |
| `moreSample` | EAO, IAO | Add up to 10 more students to a sample. |
| `saveCheck`, `submitVerification` | verifier (internal) or external officer | One student's checks; the result (doubles the sample, then takes everyone, after too many disagreements). |
| `respondVerification`, `signVerification`, `externalVerdict` | trainer / chair or HOD / EAO | The trainer's response, the signature, the external result. |
| `poeClass` | MIS, HOD | Students, units and unit marks (`marks`, as in `poeList`) of one class for the By student view. |
| `driveStatus` | MIS, HOD | The bridge's last report. |
| `marksPull`, `marksPush` | Any reads; Trainer, HOD write | The lifetime marksheet; `locked` cells and `lockedTerms` per row; `held` counts edits refused by the lock. |
| `toolsList` | Trainer, HOD, MIS, IAO | Own plans and papers; `trainer` or `all` for the office roles. |
| `toolUnsend` | Trainer (own units) | Takes a pair back while it waits. Refused once it is approved or returned. |
| `toolSave`, `toolRemove`, `toolSend` | Trainer, HOD (own units) | Record files saved in the trainer's Drive (each checked with Google: own file, college account, 20 MB at most); remove one; send a pair for approval. |
| `toolsQueue`, `toolDecide` | IAO | Pairs waiting; approve or return. Refused if the pair was sent again since it was opened (`sentAt`). |
| `toolsCount` | Any | The number on the Tools tab. |
| `toolOpen` | The trainer, HOD, MIS, IAO; EAO with a grant | A short-lived signed address (`?action=toolfile&t=`) that streams the file from the trainer's Drive, or a bridge ticket for the backup copy. `changed` if the md5 differs. |

### 8.5 Bridge actions

Both directions are signed with `BRIDGE_SECRET` (HMAC-SHA-256, rejected if more than 15 minutes old).

| From → to | Action | Purpose |
|---|---|---|
| Worker → bridge | `nudge` | "Something changed": the bridge books one sync about two minutes later. |
| Bridge → Worker | `bridgeFeed` | What changed since the bridge's cursor: units with lessons, rosters, sign-offs, marksheets, trainers and new evidence (12 class-units per page). |
| Bridge → Worker | `bridgeReport` | Folders matched, sheets made, web app URL, version. |
| Bridge → Worker | `backupJob` | Reports the bridge account's email and storage; if a backup is due and there is room, returns up to 60 approved Drive documents not yet copied. |
| Bridge → Worker | `backupDone` | Results: the copy's file ID and the md5 found (a different md5 sets `changed_at`), or the error (3 tries, then given up). |
| Bridge → Worker | `toolsBackedUp`, `backupLimit` | Backup copies made of a trainer's files (Drive ID to copy ID); how much space the backup may use. |
| Device → bridge | `upload` | A student's PDF with its upload ticket. |
| Device → bridge | `file` (GET or POST) | A file for preview, with a view ticket (valid 10 minutes). |

---

## 9. How the main mechanisms work

### 9.1 Sign-in and PINs

- PINs are 4 to 8 digits, stored as SHA-256 of `salt|pin`. Repeated digits and straight runs are refused.
- A token is `code|pin_version|issued|hmac` signed with `meta.auth_secret`. Tokens do not expire by time; they end when the PIN changes or the account is switched off (`pin_version` goes up), which signs the person out everywhere.
- Five wrong PINs lock a staff code for 15 minutes.
- **First-time PIN**: when `meta.default_pin` exists, an active account with no PIN of its own can sign in with it and is forced to choose its own (`mustChange`). A reset to the first-time PIN clears the person's hash.
- **First MIS account**: signing in as `MIS` on a database with no active MIS account creates it from `ADMIN_PIN`.

### 9.1a Trainer and Admin views (from 4.81, server 7.41.0)

- **Who gets the switch.** `twoViews()` in `app.js`: the TRAINER role, one of HOD, MIS or IAO, and units in the active loading. Everyone else is unchanged. The choice is kept per person in the device's settings (`views`), and Admin is the first view.
- **On the device** every screen asks `hasRole()`, which answers TRAINER only in the Trainer view and everything but TRAINER in the Admin view. Use `holds()` for what the person really has (background sync). `setView()` saves the open register, then reloads the page, so nothing from the other view stays in memory.
- **On the server** the Trainer view sends `as: 'trainer'`. For the actions in `VIEW_ACTIONS` the request then runs with only the TRAINER role. It can only take roles away. Saves are not in the list, so work queued in one view is never refused in the other. `roster` is not either: the device keeps the full lists and `ownStudentsOnly()` narrows them, so switching works offline.

### 9.2 Registers: offline, sync and merge

1. Every tap is saved to the device's register document, and each mark gets the time it was set (`marksAt`).
2. **Push** sends unsent revisions (20 per request) whenever the device is online; `_local/sheetsSync` records which revision the server has.
3. **Pull**: before pushing, the device asks `mySessions` for the trainer's registers changed since its cursor (at most every 2 minutes in the background, at once on a manual sync), and brings each into the local copy.
4. **Merge**, done the same way on the server and the device: for every student, the mark with the latest time wins; a mark without a time counts from the register's creation; ties go to the newer copy. Edit logs and QR check-ins are combined. The server answers `merged` with the combined copy when it differs from what the device sent, and the device keeps that copy.
5. **End-of-term lock**: a register whose term is not the active one is refused (`locked`) when the server already has a copy, unless an `unlocks` row is live for that term, class and unit. A first upload is always accepted.

### 9.3 QR check-ins

- The trainer's device makes a secret per lesson. The code changes every **20 seconds**: an HMAC-SHA-256 of `sessionId|window` with that secret, cut to 10 characters. The QR code is a link to the student app carrying the lesson and that code, so a normal camera app opens it too.
- The student's device checks the class offline, stores the check-in and sends it when online.
- The server accepts a check-in when the code matches a window the trainer's device recorded as shown (with one window either side), or, before that register has synced, when the code is genuine for about now. Until then it stays `pending`.
- Accepted check-ins mark the student Present unless the trainer marked them explicitly. Check-ins older than 150 days are folded into their register (`qrFolded`) to keep the table small.

### 9.3a Streams and combined lessons

- **Joined classes in the loading**: a slash (`ICT L5LIS-26S/L6LIM-26S`) is one class for every unit; it stays one `classes` row, takes students from more than one MIS list (the class-list import counts as "missing" only students whose `mis_class` is the list being uploaded, and `Imports.suggestStreams` suggests the slash class for an MIS list matching either part by level, year, intake and the first two letters of the programme). A comma (`ICT L6ICT-26J, ICT L6ICT-26M-CT`) is classes taught that unit together: `uploadLoading` splits it (`jointParts`) into a row per class with `joint` = the classes, and removes classes named with a comma that nothing references. The roster sends `joint` with the unit; the Mark tab offers those classes ticked (`lessonPartners`) and opens them as a combined lesson, below.

- **Streams** are found from the class codes alone: codes that differ only in a final letter A–H after the intake (`ICT L6CS-26S-A` / `-B`, `ICT L6CS-25SA` / `SB` / `SC`), when at least two such classes exist (`streamGroup` in `app.js`).
- **Combined lesson**: when a trainer's loading has the same unit in two or more streams, the Mark tab offers **Streams in this lesson**. Opening the slot gets or creates one register per ticked stream (the usual ids, the usual clash and 3-a-week checks per stream), each with `combined: [class codes]`. The screen shows a joined copy (`combineDocs`, with `_parts`); every save splits it back (`splitDoc`): each student's marks, names, times and QR check-ins go to the register of the stream whose class list has them, while notes, the edit log and the QR secret go on all. The server sees ordinary per-stream registers, so reports, sign-offs, the overview and Drive need no changes. `combined` travels in `push` and comes back through `mySessions`, so another device reopens the lesson combined too.
- **Lesson QR for a combined lesson**: all streams' registers share one secret. The QR's `s` and `t` are the first stream's; `x` maps every other stream's class code to its own code (HMAC of that stream's session id). The student app swaps in its own stream's session id and code before saving, so the server's class check (`classFromSession`) passes and the check-in lands on the right register.
- **Reports**: a class with streams is one entry (`streams:<base>`) with a **Stream** choice. A stream is open to the viewer when the unit is in their report units (all units for the HOD and MIS Officer); otherwise it is locked (taught by someone else) or absent (not in the loading). The joined choice is offered when at least two streams are open: **All streams** when that is every stream taking the unit, else **Streams A + C (yours)**. Each stream's term register is built on its own (`TermReport.build`) and the rows are put together with a stream letter (`mergeReports`). Sign-off and the end-of-term lock need one stream.
- **Wrong stream**: a trainer's roster carries only the class lists of the classes they teach, plus `streamMates` (names in those classes' other streams). In the register's **Add student** dialog the reason comes first: *In the wrong stream* turns the admission number into a list of those students (and the HOD's or MIS Officer's own lists); any other reason keeps the typed fields. Either way it makes the usual pending request (`addStudents`) for the register's stream and the student is marked at once. Pending requests reach every device in the roster (`pending`), so every trainer of that stream has the student on their registers as pending. **Move here** (`decideRequest` approve, by the MIS Officer or, for a move between streams of one class, the HOD) changes the student's `class_code`. On a combined lesson, a pending student belongs to the stream their request names (`splitDoc`).
- **Marks** use the same choice. `marks.js` keeps one sheet per stream on screen (`ms.sheets`: class, its `marks:unit:<class>|<unit>` document, whether it may be edited); every row and input carries its class (`data-cls`), so a typed mark is saved in, and pushed to, that stream's marksheet. Unlocking an ended term's marks unlocks it for each stream on screen that has it locked. The Excel and print copies of all streams carry the MIS class and every stream's lecturer.

### 9.4 Terms, weeks and hours

- Every term has **12 teaching weeks** from the first teaching day, skipping break weeks. Lessons and CAT attendance can be taken in any week. The `cat_weeks` column is no longer used (from 4.83).
- Up to 5 lessons per unit per week (from 4.83): `MAX_LESSONS_PER_WEEK` in `app.js`, `PER` in `report.js`, `PER_WEEK` in `worker.js`. A double fills two cells.
- Hours per lesson = the term's `lesson_hours`, or else the unit's hours per week ÷ lessons per week. Late and Excused count for the trainer's chosen shares (50% and 100% by default).

### 9.5 Marks for a unit's whole life

`unit_marks` holds one row per class, unit and student. On `marksPush`, each changed cell is stamped with the active term, staff code and time in `meta`. A row's newer edit wins (two devices do not undo each other). A cell entered in an ended term is kept as it was unless that term, class and unit is unlocked; the response's `held` count tells the app.

### 9.5a How a unit is assessed (from 4.84, server 7.44.0, schema 33, bridge 1.18.0)

- `syncUnits()` adds the loading's units and courses to `unit_list` and `unit_courses` on migration and after each loading upload. It never changes a type or code.
- `unitKindOf(kinds, class, unit)` gives `{ type, cdacc }`: the course's own type, else the unit's. Classes of two courses taught as one that differ get no type, so nothing is hidden. The roster sends it as `assess` and `cdacc` on each unit (`type` was already taken on the device).
- Marks and items keep their stored names (`cat1` … `prac3`, `CAT1` … `PRAC3`); *Oral* is only how they are shown. `itemName()` and `catTitles()` in `app.js` and `shapeOf()` in `marks.js` do the naming and choose the columns. Hidden columns that hold marks are shown.
- `unitsList` suggests a type from which columns have marks, and a code by matching unit names against `sp_units` in the same course and level. It saves nothing.

### 9.5b Manage (from 4.89, server 7.45.0, schema 34)

- **Reading**: `READ` in `admin.js` has one entry for each thing Manage lists. `load(key)` asks again only when the answer is over a minute old, and `redraw()` writes to the page only what changed. What was read is kept in the local PouchDB document `_local/manage` (one person, one server; removed on sign-out), so a list shows at once and offline. Drive and server figures are not kept.
- **Pages**: `REC` has one drawer for each kind (`unit`, `stu`, `cls`, `sta`, `ap`). `open(kind, id)` adds to the browser's history, so Back works.
- **Saving**: `change()` sends one change and shows its state. Changes marked `can` (they can be reversed and need no PIN) wait in `localStorage` as `manageWaiting:<staff code>` when offline and are sent in order when there is internet.
- **`studentRecord`** `{ admNo }` (HOD, MIS): one student with every unit's attendance, marks and POE status. **`history`** (HOD, MIS): `{ about: 'student' | 'unit' | 'class' | 'staff', ids }` for one page, or `{ kind, q, before, limit }` for the list, 30 at a time.

### 9.5c Classes, units and trainers (from 4.90, server 7.46.0, schema 35)

`classes.js` makes one `ClassDesk`, used by `admin.js`, for the class list, the new-class page, the unit and trainer windows and the loading comparison.

- **All or nothing**: each save is one `DB.batch()`, which D1 runs as a transaction. Its first statement checks that what the save was based on is still so (`SELECT json(CASE WHEN … THEN '1' ELSE 'stale' END)`), which fails the whole batch when it is not.
- **Once only**: every save has an `op`. A second send of the same `op` gets the first answer from `saves`.
- **Nobody overwritten**: `loading.v` goes up with each change, and `allocate` refuses an older one. Classes are protected by their code, and students by checking the class they are moved from.
- **Small updates**: `bumpRoster(env, classes)` writes the touched classes to `roster_log`; `replaceRoster(res, only)` in `app.js` changes only those on the device.
- **The unfinished class** is in `localStorage` as `classDraft:<staff code>`.
- **Measured locally** with 5,000 students, 200 classes and 150 staff: a full list is 740 KB, a change to one class 29 KB; 50 saves sent at once were all kept, the slowest answered in about half a second.

### 9.6 POE evidence

**Scanning on the device** (`scanner.js`, `poe-student.js`) is built to fit in a phone's memory, because a phone that runs out closes the browser and the app reloads:
- the JPEG header is read first (size and EXIF orientation) and the photo is decoded already shrunk to at most 2400 px on its long side (`createImageBitmap` with `resizeWidth`); the decoded bitmap is closed at once;
- straightening reads only the part of the photo the page is in, and the page is kept at most 2400 px (about A4 at 205 dpi; decoded at up to 3000 px), saved as JPEG at quality 0.94 (it is compressed again for the PDF, so little is lost twice) with a 320 px thumbnail beside it (`t-<page>` attachment), which is what the list of pages shows;
- **the PDF** (from 4.25.1): each page goes through the Document filter, which divides each colour by the page's own lighting (a heavily blurred copy) so shadows and the paper's tint go and the paper turns white, keeps the ink's colour (a trainer's red marking stays red), darkens faint strokes (a 1.6 curve) and sharpens lightly (unsharp mask, 1.2 px, 0.8). `Scanner.page()` saves it as JPEG at quality 0.9, lowered in steps to no less than 0.8 only if a page is over 900 KB: typically 400–600 KB a page. (4.25.0 made pages of writing 1-bit black and white; it was too harsh on real phone photos.) The PDF writer still accepts 1-bit pages;
- every canvas is emptied (`Scanner.release`) as soon as it is used, and the PDF is built one page at a time;
- pages are taken with a **camera inside the page** (`getUserMedia`, the rear camera at up to 3264×2448; `ImageCapture.takePhoto()` where the browser has it, else the video frame). Opening the phone's camera app through `<input capture>` sends the browser to the background, where Android often closes it ("unable to complete previous operation due to low memory") and the photo is lost. The camera is stopped while a page is adjusted and reopened for the next page. If it cannot start, the device falls back to the camera app on the next tap;
- the student app does not reload for a new version while the crop screen is open, a page is being saved, or the camera may be up (`POE.busy()`); it waits until the student is idle.

1. The student device asks `poeTicket` for a signed upload ticket (6 hours), then posts the PDF to the bridge with it.
2. The bridge saves `POE / <class> / <adm - name> / <unit> - <item> - v<N>.pdf`, signs what it saved, and the device sends that to `poeDone`. The Worker cannot be told about a file that was not saved.
3. Trainers preview through `poeView` (a 10-minute view ticket) and the bridge's `file` action. Files are cached on the trainer's device afterwards.
4. Who decides: the unit's trainer this term; if the unit is not taught this term, the trainer who had it last; the HOD always. Trainers who taught the unit earlier can view.

### 9.6a Evidence in the student's own Drive (from 4.16)

With `googleClientId` set, `google.js` signs people in with Google Identity Services (token model; the access token lasts about an hour and is kept in `sessionStorage` only).

1. **Student device** (scope `drive.file`, so it sees only files it creates): `poeDrivePlan` → finds or makes `The ARK - POE / <unit>` → resumable upload → `permissions.create` (reader, no email) for each address in the plan → `poeDriveDone` with the access token. Each step is saved on the draft, so an interrupted send resumes without a second copy.
2. **Who gets access**: the unit's trainer now (if not taught this term, the last trainer), every HOD and MIS Officer, and the backup account, as far as they have connected Google. `poeMine` lists anyone missing, and the student's device shares with them on its next signed-in sync. Nobody is removed, so earlier trainers keep access for auditing.
3. **Trainer device** (scopes `drive.file` and `drive.readonly`): `poeView` gives the file ID and md5; the device reads the file's metadata, compares `md5Checksum`, downloads it with `alt=media` and caches it with its md5. A different md5 calls `poeChanged`.
4. Files sent through the bridge before 4.16 keep `source` empty and open through the bridge as before.

### 9.6b Backup into the backup account's Drive (from 4.17, bridge 1.4.0)

There is no Shared Drive, so the archive lives in the **backup account's own Drive** (the account the bridge runs as, which every student file is shared with), in `The ARK - Archive / <class> / <adm - name>`.

- **When**: `meta.backup_plan` holds `repeat` and `hour` (East Africa Time) and `nowAt` (Back up now, which also nudges the bridge). A backup is due when `nowAt` is newer than the last start, when one is still running, or when the repeat says so (daily: not yet today; weekly: 6.5 days since the last; monthly: not yet this month), from the chosen hour.
- **How**: at the end of every bridge run (hourly or nudged), `backup_()` reports `DriveApp.getStorageUsed()` and `getStorageLimit()` to `backupJob`, then copies each file with the Drive REST API (`files.copy`, the script's own OAuth token), checking its size and md5 first. It reports in groups of 20 to `backupDone`, and keeps asking for batches until nothing is due or the run's time is up; an unfinished backup books another run in two minutes.
- **Space**: with pooled Workspace storage, Drive's `about.storageQuota` gives the whole organisation's usage and limit, so the bridge reports the account's own `DriveApp.getStorageUsed()` and the limit is `meta.backup_quota_gb` (Space (GB) in Manage → Setup → Google Drive, default 50), sent back with each job. The Worker marks the level `warn` from 80% (a banner and a Manage badge for the HOD and MIS Officer) and stops handing out work at 95%; the bridge also stops before a copy would cross 95%.
- **Changing account**: copies are made by the bridge, so a new backup account means deploying the bridge as that account (4.3) and setting the Backup account to it. If the two differ, the Worker refuses to hand out work and Manage says so.
- `meta.backup_report` keeps the last start and finish, the counts, storage and any error. Per document: `archived_at`, `archive_id`, `archive_tries`, `archive_error`.

### 9.6e Tools: plans and papers (from 4.78, server 7.39.0, bridge 1.16.0)

- **The device files, the Worker checks.** `tools.js` builds the finished PDF (pdf-lib) and saves it with the trainer's own Google sign-in to `The Ark / Teaching Tools / <term> / <CODE - Unit> / 1 Plans, 2 CATs or 3 Practical Assessments`. The demo uses `The Ark (demo)`. A new version replaces the same Drive file. `toolSave` then checks each file with Google and records it.
- **The screens** (from 4.80, server 7.40.0). `todos()` works out the trainer's next jobs from the files and checks; nothing about it is stored. `docHtml()` draws one paper as steps. The window keeps the answers in `tl.wz`, one question for each of `steps`, and `stepBack()` lets the phone's Back button (`onBack` in `app.js`) go back one question.
- **Covers** are made in `build()`. Their words come from `coverOf()`, which also draws the live cover on a computer, so change the template there. Photos become pages; Word files are converted by Google. An observation checklist gets a details page before the trainer's items and an outcome page after. The number of pages added is saved, so `ownPages()` can change a cover without a new upload.
- **Opening for the office** needs the trainer's kept Google sign-in, so the Worker needs `GOOGLE_CLIENT_SECRET`. Without it a trainer can still save and open their own.
- **Approval** is for a pair (Candidate Tool with Assessor Guide, Practical Assessment Tool with observation checklist). Saving or removing either part clears it.
- **Trainer POE**: `toolSlot()` shows the learning plan as the scheme of work, session plans as lesson plans and complete pairs as papers. A file uploaded in Trainer POE itself wins.
- **Backup**: the bridge copies each trainer's `The Ark` folder to `The ARK - Archive / Trainers / <trainer>`, keeping the folders and copying only what changed. Registers and marksheets are left out (they are backed up already). A file the trainer removes keeps its last copy.

### 9.6d Internal verification (from 4.27, server 7.0.0, schema 12)

- **Who reads what.** `seesAll(me)` is HOD, MIS or IAO (evidence lists, registers, marks, class lists); the IAO cannot approve, return or write. `visitorOnly(me)` (EAO and no other role) gets no class lists; its `poeList` holds only the sampled students' approved evidence of the class-units given to it, once submitted. A verifier's `poeList` adds the approved evidence of their class-units. `poeView` sends a bridge ticket instead of a Drive file ID when the file is not shared with the person (the backup account the bridge runs as can read every student file).
- **Sampling** (`samplingFacts`, `drawSample`, `sampleSize`): population = students with an approved submission in the class-unit. `size = N ≤ 10 ? N : min(N, max(10, ⌈√N × risk⌉))`. Risk 1.5 if the trainer has no loading for the unit in another term or no submission there was ever returned; 2 if the trainer's last submitted verification was `not_verified`. Must-includes in order (while room): same item returned then approved; approved files with `changed_at`; one random student from each third of the unit-mark average. The rest: Fisher–Yates with a mulberry32 generator seeded from `seed` (saved, so the draw can be repeated).
- **Escalation** on submit: with 2 or more disagreements, or more than 20% of the sample, round 1 doubles the sample and round 2 takes in everyone (new students drawn from the seed with `:r2` / `:r3`); round 3 accepts a result.
- **Accounts with an end date**: `login` and every request refuse a staff row whose `ends_on` is before today (East Africa Time).

### 9.6c The term register's columns, and CATs (from 4.83, server 7.43.0, bridge 1.17.0)

- `TermReport.build` puts lessons in `cells` (5 a week, oldest first), counts each week's in `used`, and lists each CAT, practical or old extra register as `cats: [{ w, key, label }]`, with a row's marks in `cat[key]`. `TermReport.columns(r)` is the one plan of what is shown: the weeks with something marked, latest first, headed with their dates; in each, at least 2 lesson columns, then its CATs and practicals. The screen, the list view's strip, print and Excel all draw from it. CATs do not count in the hours. With all streams together, a week is as wide as the stream with the most lessons, and the same CAT in the same week is one column.
- Print is one grid table per A4 page, `PRINT_ROWS` (24 rows on the first page, 31 after). Over 32 columns it uses the narrower `.rp-many`; the most there can be (12 weeks of 5 lessons and 7 CATs) still fits. When the last page has no room for the comment boxes, its last four students move to a new page with them.
- `Xlsx.registerFile` lays the template's rows out again for the number of columns: cells, column widths, merges, the % formula and the print area. `TermReport.catTable()` adds the **CATs** sheet (`sheet2.xml`, with its workbook, relationship, content type and `app.xml` entries).
- **CAT attendance (from 4.82, server 7.42.0).** A register of kind `cat` has a title from `CAT_TITLES` (`app.js`, repeated in `staff-outbox.js`) and a date, but no lesson time: the title's code (`C1`-`C4`, `P1`-`P3`) takes the place of the lesson in its id. Registers made before 4.82 (kind `cat` with a lesson, or `extra`) still open and count.
- `catTable()` (in `report.js` and, the same, in `worker.js`): the first register of each title is a column. The same title on a later date, a supplementary CAT (after the latest CAT the student missed) or an old `extra` makes it up, and the student reads `Ab (Supplementary CAT - Sat 19 Mar)`. One that makes up nothing gets its own column.
- The Drive copy: `bridgeFeed` sends `weekCols` (worker `registerColumns()`, the same plan), each row's marks in that order as `vals`, and `catTable`. `cells` (3 a week) is still sent for a bridge older than 1.17.0.

### 9.7 Keeping Drive up to date

- After any action in the nudge list (registers, marks, evidence, sign-offs, term, loading, class lists, staff changes, archive), the Worker posts a signed `nudge` to the bridge, at most once a minute (an atomic `INSERT … ON CONFLICT … WHERE` on `meta.drive_nudged_at`).
- The bridge books a one-off `syncOnce` trigger two minutes later, only if none is pending, and deletes it when it runs, so triggers never pile up.
- An hourly `sync` trigger catches anything missed. A long sync stops before Apps Script's 6-minute limit and books a follow-up.
- From 1.3.0, each sync first creates a folder for every trainer in the loading who has none.

### 9.8 Student notifications

On a POE decision the Worker sends an **empty** Web Push message (no payload, so nothing to encrypt) to the student's devices, signed with a VAPID JWT (ES256 via WebCrypto, cached 12 hours per push service). The student's service worker wakes, calls `notices`, and shows the decision. Addresses that answer 404/410, or fail 10 times in a row, are dropped.

### 9.9 Absences

`absences` counts in SQL, using `json_each` over `sessions.data`: per class, unit and student, lessons marked Absent (doubles count two) in the chosen term, keeping only those over the limit, plus lessons held per class-unit. Archived classes are left out.

### 9.10 Archive and delete

Archiving sets `classes.status = 'archived'`; the roster and overview then leave those classes, their loading and their students out. Deleting (archived classes only, with the typed name) removes the class's rows from every table: check-ins, sessions, marks, sign-offs, unlocks, loading, units, push addresses, devices, evidence, requests, trainees and the class itself. The app downloads `classExport` first. Drive is never touched.

---

## 10. Load and free-plan budget

How often devices ask the server:

| Situation | Interval |
|---|---|
| App off screen (another app, or the device locked) | Nothing |
| Lesson QR on screen | Every 4 seconds |
| Today's QR register open | Every 15 seconds |
| Otherwise | Every minute; every 3 minutes after 10 minutes untouched |
| QR lesson register upload | Every 2 minutes, and when the QR is closed |
| Student app | When it opens, comes back into view, after an upload, and on a notification; check-ins every minute while unsent |

`loadtest/` has the tools: a Locust model of real traffic, a saturation test, a read-only probe safe for the live server, a seeder (1,200 students by default, 10,000 with `STREAMS=334 TRAINERS=200`), a CPU-time meter, and a model of a school day against the free plan. See `loadtest/README.md` for how to run them and the results.

---

## 11. Local development and testing

### 11.1 Run the Worker locally

```
npx wrangler dev --config worker/wrangler.test.toml --local --port 8090 --persist-to .work/d1state
```

`worker/dev.js` wraps `worker.js` and adds helper endpoints (never deploy it):

| Endpoint | Does |
|---|---|
| `/__reset` | Empties the database, loads sample classes and the test MIS sign-in (`MIS` / `2468`). |
| `/__dump` | Every table as JSON. |
| `/__pin?code=&pin=&create=1&roles=&name=` | Sets a PIN, creating the account if asked. |
| `/__nudgeReset` | Clears the nudge rate limit. |
| `/__seedClass`, `/__addTrainee` | Extra sample students. |

### 11.2 Run the apps locally

Serve the repository root (for example `python -m http.server 8080`) and open `http://localhost:8080/`. Point the app at the local Worker in the browser console with `saveSettings({ serverUrl: 'http://localhost:8090/exec' })`.

### 11.3 Screenshots for the guides

`python docs/make-screenshots.py` (from the repository folder) rebuilds every image in `docs/images/` from the current code: it starts the Worker locally with a throw-away database, serves the apps, creates an invented demo department (term, loading, a class of 24 students, registers, marks, evidence, a pending student, a submitted register), and photographs both apps in Chromium at phone size, plus one desktop view. The student's camera is fed a picture of a written page, so the in-app camera and the multi-page flow run too. Needs Node.js and Python with `playwright`, `reportlab` and `Pillow`. Run it after any change to a screen, and add a step for any new screen the guides describe.

### 11.4 Browser tests

The Playwright suites, mocks (Drive bridge, Apps Script, push service) and fixture generator live in `../dev-tests`, **outside this repository**. `bash runw.sh <test>.py …` runs them against the local Worker; `all2.sh` runs the lot. They need Node, Python with `playwright`, `openpyxl` and `reportlab`, and Chromium. They have not been updated for every change since app 4.8.

### 11.5 Screen wording and style

Keep to these on every screen, export and printout:

- **Plain, friendly words** in sentence case; no jargon ("VAPID", "webhook").
- **Several rows at once go through `picks.js`.** Never add a button row above a list. Mark an action `bad` when it cannot be reversed, give `undo` only when the app can put things back exactly, and say in `say` what happens.
- **One row of tabs, one box, one "?".** Write a screen's inner tabs, choice boxes and help as plain HTML, then list the tabs in `TITLES` in `simple.js` and each list in `LISTS` in `finder.js`, which show them the simple way. Options (or buttons) of a status control carry `data-c` (`r` red, `a` amber, `g` green, `b` blue, `n` grey) and `data-n` (how many); one without `data-c` is offered in the box only. A select whose first option is `""` can be cleared; `data-must` marks one that always has a choice. Anything the finder draws must be the same when drawn twice, as every change in the page refreshes it. Give a paragraph that only explains the class `help`. Never give it to an error, a warning, what a delete removes, or why something is switched off: those stay in view.
- **Say it once.** Before adding text, check what the tabs, the line and the headings already say. A figure or name appears in one place on a screen; a list of five or fewer has no filter box; long tables and rare actions stay folded; the same error is one row with a count.
- **Little at a time.** A label says only what is needed to choose: *Week 6 - 12 Oct*, *Week 6 - CAT*, not every date of the week.
- **A hyphen with spaces ( - ) separates pieces of information**: *FOP - Fundamentals of Programming*, *Lesson 2 - 9.00–10.30*, *CAT 1 - stream A*, *12 sat - 3 absent*. Not "·" and not "—". An en dash stays only inside a range (*9.00–10.30*); a dash inside a sentence is punctuation, not a separator.
- **Short, whole-word tab names**: Attendance, Reports, POE, Board, Tools, Manage, Practicals, Profile. Never "(s)": use `plural(n, 'register')` from `tables.js`.
- **The department** is written *Department of Computing and Informatics* on documents (the marksheet's title block, in `templates/marksheet.xlsx` and the Drive copy).

Registers saved before 4.25.2 keep "·" in their stored lesson label (for example *CAT 1 · Lesson 3 · 10.30–12.00*); code that reads a label accepts either.

---

## 12. Operations

| Task | How |
|---|---|
| **Look at data** | Cloudflare → D1 → `rvnp-attendance` → **Explore Data**, or **Console** for SQL. |
| **Undo a mistake** | D1 → **Time Travel** restores the whole database to any minute in the last 7 days. |
| **MIS locked out** | D1 Console: `DELETE FROM staff WHERE code = 'MIS';`, then sign in as `MIS` with `ADMIN_PIN` (change the secret first if forgotten). |
| **A student changed device** | The HOD or MIS Officer taps **Reset phone** in Manage → People → Students. (By hand: `DELETE FROM devices WHERE adm_no = '…';`.) They then set up the new device. |
| **Worker logs** | Cloudflare → the Worker → **Logs** (live), and **Deployments** for build logs. |
| **Bridge logs** | Apps Script → **Executions**; **Triggers** should show one hourly `sync` (plus at most one pending `syncOnce`). |
| **Check versions** | `?action=ping` on the Worker; GET on the bridge's `/exec`; Profile in the app shows `app vX.Y.Z`. |
| **Audit** | The `audit` table records sign-offs, staff and PIN changes, phone resets, term saves, imports, unlocks, archives, deletions and evidence decisions. |

---

## 13. Security and privacy

- **No secrets in the repository.** `config.js` holds only public addresses and the VAPID public key. Secrets live in Cloudflare and in Apps Script Script Properties. `.clasp.json` and clasp credentials are git-ignored.
- **Staff actions** need a signed token; roles are checked on the server for every action.
- **Student actions** are limited to the registered device-student pair. One device belongs to one student and one student to one device. The device ID is random and kept in that browser's storage (IndexedDB and `localStorage`), so each browser on a phone is a separate device; web pages cannot read a hardware ID that all browsers share. A reset (Manage → People → Students) frees the student for a new one.
- **QR codes** cannot be forged or reused: they are HMACs that change every 20 seconds and are checked against the trainer's record.
- **Drive access** is only through tickets the Worker signs (upload 6 hours, view 10 minutes), so the bridge's open web address cannot read or write anything else.
- **Google sign-in**: students grant `drive.file` (the app's own files only); staff also grant `drive.readonly`, needed to open files students shared with them. Access tokens stay in the browser tab (`sessionStorage`); the Worker receives one only to check a file or an account with Google, and never stores it. Only `GOOGLE_DOMAIN` accounts are accepted, on the device and on the server.
- **The first-time PIN** is shared by everyone without their own PIN; treat it like a password and give it out privately. It is stored only as a salted hash.
- **On devices**: registers and evidence stay on the device until sent. Trainers' devices also keep the last 60 evidence files opened. **Erase this device** removes everything.
- **The `?notes=1` overlay** never captures text typed into inputs, but it does capture text printed on the screen.

---

## 14. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| `"The database is not connected"` | The Worker has no D1 binding named `DB`. |
| `First sign-in: add the ADMIN_PIN secret` | Set `ADMIN_PIN` and try `MIS` again. |
| Devices keep the old version | `CACHE` in `sw.js` was not bumped, or a new file is missing from `ASSETS`. |
| Manage → Setup → Google Drive not connected | `BRIDGE_SECRET` and the bridge's `SECRET` differ, `WORKER_URL` is wrong, or the web app is not deployed for **Anyone**. |
| Sheets stop updating | Apps Script → Triggers: run `setup()` once if the hourly `sync` is missing; check **Executions** for errors. |
| clasp says "The caller does not have permission" | clasp is signed in as an account without access to the project. Sign in as the owner (`clasp login`) or share the project with that account as Editor. |
| Students cannot upload evidence | The bridge's address is the school-only form (`/a/macros/…`), or the deployment is not open to Anyone; redeploy as described in [4.3](#43-google-drive-bridge-about-10-minutes). |
| No notification switch for students | `vapidPublicKey` is empty in `config.js`, `?action=ping` shows `"push":false`, or the student is on an iPhone without the app on the Home Screen. |
| A register is refused as `locked` | It belongs to an ended term; unlock it from that term's report. |
| Marks show as locked | Entered in an ended term; unlock from the Marks notice. |
