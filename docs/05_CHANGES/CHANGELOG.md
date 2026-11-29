# Changelog
All notable changes to this project will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.2.10] - 2026-11-30
### Changed
- **Automatic Bidirectional Sync on Appearance & Edits (Desktop & Android)**:
  - Upgraded `public/assets/js/localStore.js` with full operation-log tracking (`syncOperations`, `syncVector`, `CREATE`/`UPDATE`/`DELETE`) and WebCrypto HMAC-signed `/api/sync/handshake` -> `/api/sync/pull` -> `/api/sync/push` synchronization so Android ↔ Desktop and Android ↔ Android sync encrypted deltas automatically without duplicate entries.
  - Added UDP peer wakeups (`window.__onUdpPeerSeen`) in `MainActivity.java` `startUdpBeaconResponder`, automatic background sync triggers in `public/assets/js/app.js` (startup, `rupeetrack:data-changed`, app focus/`visibilitychange`, online reconnect, and 15s polling), and debounced `app.locals.triggerPairedAutoSync` on Desktop transaction mutations (`server.js`, `transactionController.js`, `syncController.js`).

### Fixed
- **Exclude Already-Paired Devices from Find Nearby Devices**:
  - Updated `src/services/discoveryService.js` (`getNearbyPeers`, `scanLanPeers`), `src/controllers/syncController.js`, `public/assets/js/localStore.js` (`discoverNearby`), and `public/assets/js/app.js` (`renderNearby`) so devices whose status is already `Paired` no longer reappear in Find Nearby Devices with a `"Re-pair"` button; instead, discovering a paired peer silently refreshes its IP/port and triggers background auto-sync.
- **Fixed Android `syncPeer` Unreachable Crash & Thin-Client Hijack**:
  - Fixed `if (h.ok)` `ReferenceError` -> `if (res.ok)` inside `localStore.syncPeer`, verified remote `device_id === peer.device_id` before syncing, filtered `127.0.0.1`/self IPs, prevented overwriting `mm_server_url` during P2P sync, and coalesced concurrent syncs per peer (`_syncInFlight`).

## [1.2.9] - 2026-11-29
### Changed
- **Calendar UI Upgrade (Desktop & Android)**:
  - Made `#calendar-day-panel` a full-height sticky inspector beside `.cal-board` on Desktop with a live 3-column **Day Summary Strip** (`Income`, `Expense`, `Day Net`), clickable `#cal-month-label` month-jump picker, uniform calendar row heights across all weeks, transfer activity indicators (`⇄`), and ultra-compact non-truncating mobile flow badges (`+48k`, `-12.5k`) + color dots verified on `360×800` Android (`CPH2239`).

### Fixed
- **Strict Same-IP & Self-Device Discovery Filtering**:
  - Updated `MainActivity.java` (`getLocalIpv4Addresses`, `probeHttpPeer`, UDP listener in `DiscoveryBridge`), `public/assets/js/localStore.js`, and `src/services/discoveryService.js` to filter non-LAN cellular/tunnel/USB interfaces (`v4-*`, `clat`, `p2p`, `rndis`, `usb`), ignore `127.0.0.1`/loopback self-probes, verify peer `lan_ips` non-overlap and `fingerprint` inequality against self, auto-clear stale self-pointing `mm_server_url`, and include `initiator_approved`/`responder_approved` booleans in `localStore.pollIncomingPairingStatus`.
- **Nearby Device Card Layout on 360dp Phones**:
  - Switched `#nearby-devices-list` to single-column full-width layout (`minmax(0, 1fr)`) below `960px` and constrained `.nearby-device-addr` ellipsis + `.btn-pair-nearby` flex-shrink in `public/assets/css/styles.css` and `public/assets/js/app.js` so discovered peer hostnames and the `Pair` button never overflow on narrow phone screens.

## [1.2.8] - 2026-11-29
### Changed
- **Full Desktop Linux & Mobile Phone UI Redesign**:
  - Expanded Desktop workspace container (`1380px`) and compacted sidebar (`224px`) and topbar (`48px`), eliminating large outer gutters and redundant card wrappers while keeping crisp contrast tokens across Dark & Light themes.
  - Redesigned **Overview**: paired unified Net Balance / Income / Expenses KPI strip + insights bar alongside a compact 2×2 **Accounts & Wallets** panel on Desktop (and horizontal single-row swipe ribbon on Mobile), aligned `#stats-mode-tabs` onto a single crisp 4-tab row, and brought charts cleanly above the fold.
  - Redesigned **Ledger**: merged month switcher and summary strip onto one top bar, streamlined inline **Quick Log** presets bar, added explicit `From` / `To` labeled date inputs with uniform `34px` filter controls, and optimized mobile row padding.
  - Redesigned **Calendar**: implemented a Desktop **Master-Detail Split** (`.cal-workspace`) docking the Selected Day Inspector sticky alongside the 7×6 calendar grid (`0px` vertical scroll on 1280×820), and fixed `formatCompactCurrency` thresholds in `state.js` so mobile cells show crisp `+₹48k` / `-₹2.5k` values instead of `-₹0L` while fitting the selected day card on screen.
  - Redesigned **Wallets, Budgets & Goals, Debts & Recurring, Settings & Sync, and `#modal-txn`**: removed Desktop-redundant shortcut cards on Wallets (replacing stale `"QR pair"` text with `"Wi-Fi pair"` on mobile), converted Budgets & Goals and Debts & Recurring into balanced 2-column Desktop grids (removing the 65% bottom empty space on Debts & Recurring), restructured Settings into a 2-column Desktop control bento (`1975px` -> `1086px`), converted `#modal-txn` into a 2-column Desktop layout with custom pill switch toggles and single context-appropriate Save button per platform, and unified all screen names (`Overview`, `Ledger`, `Calendar`, `Wallets`, `Budgets & Goals`, `Debts & Recurring`, `Settings & Sync`).

## [1.2.7] - 2026-11-29
### Fixed
- **Android In-Place Upgrade & Persistent Release Signing**:
  - Added persistent Android release keystore signing (`signingConfigs.release` in `android/app/build.gradle`) backed by GitHub Actions repository secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) and `scripts/build-apk.sh` (`assembleRelease`) instead of ephemeral per-run debug keys, eliminating Android `"App not installed"` (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`) signature mismatches across future releases.
  - Improved `MainActivity.UpdaterBridge.installApk` to check `canRequestPackageInstalls()` on Android 8+, guide the user to `"Allow from this source"` if disabled and automatically resume installation upon return, enforce manual HTTPS redirect validation (`setInstanceFollowRedirects(false)`), flush (`getFD().sync()`), and verify downloaded APK integrity before launching Android PackageInstaller.

## [1.2.6] - 2026-11-29
### Changed
- **Port-18473 Everywhere & Strict Mutual-Approval Key Exchange**:
  - Enabled a native Java `ServerSocket` HTTP listener on port `18473` (with `HttpBridge` into WebView `localStore.js`) inside Android `MainActivity.java` so Android phones keep port `18473` listening on Wi-Fi just like Desktops.
  - Replaced 1-sided/pre-key pairing with a strict two-sided deferred-key mutual-approval flow: clicking **Pair** pops up a symmetric alert with matching 6-digit code and **`Allow & Share Key` / `Deny`** buttons on **both** devices (`#modal-outgoing-pair` & `#modal-incoming-pair`). Zero ECDH keys are exchanged unless **both** devices tap Allow; if either taps Deny, both alerts close and no encryption key is shared or saved.
  - Added full RFC-5869 WebCrypto HKDF-SHA256 (`deriveSharedSecretHexWebCrypto`), HMAC verification (`verifySyncHmacWebCrypto`), and bidirectional HTTP sync endpoint routing inside `localStore.js` so Desktop ↔ Android and Android ↔ Android pairing & sync work natively over port `18473`.

### Removed
- **Complete QR Scan & QR Share Removal**:
  - Removed all QR UI buttons and modals (`#btn-pair-new`, `#btn-join-qr`, `#modal-pairing`, `#modal-join-pairing`), camera QR scanner (`startQrScanner`/`stopQrScanner`), vendor libraries (`qrcode.min.js`, `jsqr.js`), `CAMERA` permission & `<uses-feature android:name="android.hardware.camera">` from `AndroidManifest.xml`, and obsolete frontend/bridge QR API methods.

## [1.2.5] - 2026-11-29
### Fixed
- **Backend Data-Integrity & Sync Fixes**:
  - Fixed `PUT /api/transactions/:id` (`src/services/transactionService.js`) silently wiping `notes`, `fee`, and `receipt_image` when updating a transaction.
  - Fixed `restoreEncryptedBackup` (`src/services/backupService.js`) deleting `recurring` and `tombstones` without restoring them and omitting v1.1+ columns (`notes`, `fee`, `receipt_image`, `archived`, `credit_limit`, `billing_day`, `due_day`, `categories.parent_id`).
  - Fixed month-boundary double-counting in `analyticsService.computeInsights` (`<=` against next-month `00:00:00.000Z`).
- **Frontend & Standalone Android Fixes**:
  - Made the in-app calculator keypad (`#calc-pad`) accessible again (removed permanently-hidden `collapsed` class with no toggle).
  - Fixed `localStore.js` bugs: removed 4 shadowed duplicate object keys (`getCurrentDevice`, `listDevices`, `listConflicts`, `listBackups`) and orphaned `defaultDb().device`; fixed `listSyncSessions` returning `[]`; fixed `closeYear` overwriting the backup it just created; added `from`/`to`/`offset`/`limit` filtering in `getTransactions`; computed real pending debts in `computeSummary`; fixed backup field names (`file_path`, `record_count`), conflict ID matching, and default wallet icons (`banknote`, `landmark`).
  - Fixed leaked `outgoingPollTimer` when dismissing `#modal-outgoing-pair` via `Escape`, backdrop click, or Android Back.

### Removed (Dead Code & Boilerplate Cleanup)
- Removed unused backend functions & exports (`budgetModel.findById`, `transactionModel.findByUuid`, 5 unused constants in `src/config/constants.js`), unused destructured variables (`device_id`, `diag`, `flushed`), write-only `state.pendingSyncCount`, redundant DOM/modal writes in `modals.js`, duplicate `[data-close="modal-join-pairing"]` listener, unused `api`/`localStore` wrappers (`deleteWallet`, `getUpcomingRecurring`, `pairWithNearbyHost`, `getDiagnostics`), duplicate JDK blocks in `scripts/build-apk.sh`, and stale `dist-desktop/` in `.gitignore`.
- Removed unused `.device-status-pill*` CSS rules and merged duplicate `@media (max-width: 960px)` block in `public/assets/css/styles.css`.
- Removed unused Android boilerplate resources & broken dummy tests (`drawable/ic_launcher_background.xml`, `drawable-v24/ic_launcher_foreground.xml`, `layout/activity_main.xml`, `ExampleInstrumentedTest.java`, `ExampleUnitTest.java`, unused `<external-path>` in `file_paths.xml`, unused Firebase `google-services` Gradle plugin), and updated remaining Android/Capacitor `"Money Manager"` branding to **`RupeeTrack`**.

## [1.2.4] - 2026-11-29
### Added
- **AirDrop / LocalSend-Style Live Notification Mutual Pairing (Zero QR Required)**:
  - Clicking **Find Nearby Devices** lists all nearby RupeeTrack Desktops and Android phones on the same Wi-Fi network, each with a clickable card and **Pair** button.
  - Clicking **Pair** sends a live pairing notification to the other device (via HTTP + SSE for Desktop targets, and LAN UDP `pair_request` on port `41234` for Android targets) with a matching 6-digit **ECDH P-256 Verification Code** (`#modal-outgoing-pair` on sender, `#modal-incoming-pair` popup on any view of receiver).
  - When the other device clicks **Accept & Pair**, both sides exchange ephemeral ECDH `P-256` public keys, derive an identical shared encryption/HMAC key, mark each other as `Paired`, and immediately run an encrypted sync — no QR code scanning required! (QR and Connect-by-IP remain available under **Advanced**.)

## [1.2.3] - 2026-11-29
### Changed & Fixed
- **Professional Calendar Redesign (`#view-calendar`)**:
  - Replaced the flat borderless calendar with a structured `.cal-board` grid featuring hairline 1px cell dividers, uppercase weekday header bar, subtle weekend shading, and complete leading/trailing dimmed prev/next-month days (clickable to jump months).
  - Upgraded day cells with circular **Today** badge, transaction count chips, and soft-tinted right-aligned tabular currency pills (`+₹12,500`, `-₹64,016` via `formatCompactCurrency`) instead of raw unformatted numbers.
  - Added a **Today** quick-jump button, active-days counter badge, dynamic color-coded **Net Cashflow**, auto-selection of Today or the latest active day in the month, and a **`+ Add Entry`** button in the selected-day panel that pre-fills `#modal-txn` with that exact date.
- **Global Negative Currency Formatting (`formatINR`)**: Fixed negative amounts rendering as `₹-64,756.00` so they now render properly as `-₹64,756.00` across Calendar, Ledger, Wallets, and Overview.

## [1.2.2] - 2026-11-29
### Fixed
- **Nearby Device Discovery & 1-Click LAN Pairing (Desktop ↔ Desktop & Android ↔ Desktop)**:
  - Fixed Desktop **Find Nearby** (`GET /api/devices/nearby`) which previously only returned already-paired peers from diagnostics instead of scanning the LAN.
  - Upgraded `src/services/discoveryService.js` to broadcast UDP announcements and immediate-reply `discover` probes across **multicast (`224.0.0.251:41234`)**, **global broadcast (`255.255.255.255:41234`)**, and every active LAN interface's **directed subnet broadcast** (e.g. `192.168.1.255:41234`), track unpaired nearby devices in memory, and perform a fast parallel `/24` LAN HTTP scan.
  - Added `POST /api/pairing/pair-nearby` for true 1-click ECDH pairing between Desktop hosts, and fixed Desktop's `Find Nearby` list to show **Show QR** guidance when detecting an Android phone beacon.
  - Added native Android LAN discovery (`RupeeTrackDiscovery` in `MainActivity.java` with `ACCESS_WIFI_STATE`, `ACCESS_NETWORK_STATE`, and `CHANGE_WIFI_MULTICAST_STATE`): runs a background UDP beacon/responder on port `41234` so Desktops see the phone, and scans the phone's **exact active Wi-Fi subnet** in ~1.2 seconds using a 48-thread native Java socket pool + UDP discover probes (works on any router or hotspot subnet, eliminating slow WebView fetch timeouts).
  - Displayed each device's live LAN IP & port directly on **Settings → This Device** and upgraded **Advanced: Connect by IP** into a 1-click **Pair by IP** action.

## [1.2.1] - 2026-11-29
### Fixed
- **Dark Mode & Linux WebKitGTK Native Control Contrast**: Added `color-scheme: light dark`, inline pre-paint `<head>` theme init (eliminating white FOUC), custom SVG dropdown styling (`appearance: none` + dark `<option>`/`<optgroup>` colors) to eliminate unreadable white-on-white `<select>` boxes in Linux Tauri/WebKitGTK, dark calendar icon inversion, and WCAG AA contrast tokens across text, buttons, checkboxes, file inputs, and toasts.
- **Broken `Update App` Crash (`isCapacitorNative`)**: Defined `isCapacitorNative()` in `public/assets/js/app.js` (fixing the `ReferenceError` that prevented **Update App** and the startup update badge from running) and added a recovery reset if a desktop OS password prompt is dismissed.
- **Modal Stacking, Security & Keyboard Shortcuts**: Added a `modalStack` z-index manager with body scroll lock in `public/assets/js/modals.js` so child modals (`#modal-module-detail`, `#modal-txn`) always open above parent modals (`#modal-yearly-manager`, `#modal-wallet-detail`), prevented `Escape` from bypassing `#passcode-lock-overlay`, closed only the topmost modal on `Escape`/Android Back (stopping QR camera streams cleanly), and guarded `n`/`/` shortcuts against modifier keys and open modals.
- **Layout, Charts & Interactive UX**:
  - Aligned the Ledger `.filter-bar` into a clean 4-column desktop / 2-column mobile grid so the `Reset` button never orphans awkwardly, and made `#btn-toggle-filters` mobile-only.
  - Upgraded `public/assets/js/charts.js` with empty-state messages, system font stack fallback, currency-formatted axes/tooltips, higher dark grid contrast, responsive mobile legend placement, and clean single-column/hidden grid layout on Overview stats tabs.
  - Fixed `#btn-add-category` in Wallets to call `openCategoryForm()`, made archived Yearly Books transactions read-only, added 2-tap confirmation + `Select All`/`Deselect All` + filter-change reset for Bulk Ledger actions, made Split Bill and Recurring mutually exclusive, read clipboard silently on `Paste SMS`, fixed Credit Card utilization and ordinal suffixes (`1st`/`2nd`/`3rd`), added `Enter` submit on Passcode inputs, added `try/catch` guards on async UI handlers, replaced remaining `"Money Manager"` branding with `"RupeeTrack"`, and used the active currency symbol for hidden balances.

## [1.2.0] - 2026-11-29
### Added
- **Yearly Books, Fresh Annual Calculations & Rollover Backup (`/api/years`)**:
  - Added a **Year Selector** (`#analytics-year-select`) on Overview supporting both **Calendar Year (Jan–Dec)** and **Financial Year (Apr–Mar)** so every year has its own independent Income, Expense, Net Balance, Category, and Monthly calculations.
  - Added **Yearly Books & Rollover** manager (`#modal-yearly-manager` in Overview & Settings) with 1-click **Backup Year** (saves encrypted `.mmbak` + plain `.csv` under `backups/yearly/<year>/`), **Close & Roll Over** (automatically creates full backups, archives the closed year into `archived_transactions` & `yearly_archives`, carries forward every wallet's exact closing balance into the new year's opening balance, and resets annual Income/Expense calculations cleanly), **View Archive**, **Export Year CSV**, and **Restore to Active**.
  - Added full offline Android parity in `public/assets/js/localStore.js` and comprehensive integration tests in `tests/unit/yearlyService.test.js`.

## [1.1.1] - 2026-11-29
### Fixed
- Added a visual **Software Update** modal (`#modal-app-update`) showing live Current vs. Latest GitHub Release comparison, release notes, automatic download/install progress when an update is available, clear "Up to date" status when already current, and a 1-click **Reinstall** / **Check Again** action.
- Disabled stale HTTP static caching (`Cache-Control: no-store`) in `src/app.js` and auto-unregistered legacy Service Workers / WebKit `CacheStorage` on startup so updated desktop binaries always render the latest UI immediately.
- Fixed **Export PDF Statement** in Tauri WebKitGTK by printing from a native `@media print` `#print-statement-root` container instead of blocked `window.open()` popups.
- Added instant parsed confirmation feedback for **Paste SMS** and reset duplicate-detection state on every modal open.

## [1.1.0] - 2026-11-28
### Added
- **Auto-Post Recurring Bills + Due Reminders**: Added `auto_post` on recurring schedules (`POST /api/recurring/process-due`, automatic startup + hourly runner), `GET /api/recurring/upcoming?days=3`, and an **Upcoming Bills (Next 3 Days)** banner with 1-tap `Log Now` on Overview.
- **Split Expense → Auto-Create Debt**: Added collapsible **Split Bill** option inside Expense entry (`POST /api/transactions/split`) that atomically logs your share as an Expense and records the friend's share under **Debts (Lent)**.
- **Smart UPI / Bank SMS Quick-Parse**: Added `parseFinancialSms` (`src/utils/smsParser.js`, `public/assets/js/smsParser.js`), 1-tap **Paste SMS** inside Transaction entry, and Android `ACTION_SEND` (`text/plain`) Share-Target intent so shared UPI/bank SMS pre-fills amount, type, wallet, category, and merchant.
- **Smarter Insights & Reports**: Added MoM spend comparison, daily burn rate, projected month-end spend, savings rate, top movers, 6-month **Net Worth Trajectory** line chart (`#netWorthChart`), analytics date/tag presets (`7D`, `30D`, `This Month`, `FY Apr–Mar`), **Credit Card Mode** (`credit_limit`, `billing_day`, `due_day` + utilization bar on wallets), smart duplicate-entry warning, and **Export PDF Statement**.
- **Native Desktop & Mobile Polish**: Added Tauri v2 **Single-Instance Window** lock + **System Tray** (*Open*, *New Transaction*, *Quit*, minimize-to-tray to keep LAN sync live), **Silent Startup Update Badge**, **5-second Undo Delete** snackbar, **Bulk Ledger Actions** (`POST /api/transactions/bulk`: Select All, Set Category, Add Tag, Delete), idle **Auto-Lock Timeout**, and Android **Biometric Unlock** (`BiometricPrompt`).
- **Sync & Data Safety**: Added **Custom Auto-Backup Folder** (`auto_backup_dir` setting for Syncthing / Google Drive / Dropbox) and **Live Sync Activity Indicator** on the topbar sync pill.

## [1.0.1] - 2026-11-28
### Fixed
- Fixed GitHub release update check/download timeouts on IPv6-blackholed Wi-Fi networks (`UND_ERR_CONNECT_TIMEOUT`) by switching `src/services/updateService.js` to IPv4-first `https` (`family: 4`) with redirect handling.

### Removed
- Removed remaining PWA assets (`public/manifest.json`, `public/sw.js`, `<link rel="manifest">` in `public/index.html`, and stale copies in `src-tauri/resources/public/`) so RupeeTrack operates purely as a standalone local desktop (Tauri) and Android (Capacitor) application with zero PWA integration.
- Removed web-browser launchers (`scripts/windows/Launcher.cs`, `scripts/linux/install.sh`) and PWA Service Worker registration (`navigator.serviceWorker.register` in `app.js`) in favor of standalone Electron desktop apps (`RupeeTrack-Windows-x64.exe`, `RupeeTrack-Linux-x64.AppImage`) and Android (`RupeeTrack.apk`).

### Added
- **One-Click Auto-Update & Install (`Update App`)**: Added a prominent `Update App` button in the desktop sidebar footer (`#btn-sidebar-update`) and upgraded Settings `Update App` (`#btn-check-updates`) so a single press checks GitHub Releases and automatically downloads, installs, and relaunches the latest version across Linux `.deb` (`pkexec apt-get install`), Linux `.AppImage` (atomic in-place swap), Windows `.exe` (silent NSIS `/S` install + relaunch), and Android `.apk` (native `RupeeTrackUpdater.installApk` via `FileProvider`).
- **In-App GitHub Release Updater**: Added `Check for Updates` in Settings (`#btn-check-updates`, `GET /api/app/update-check`, `POST /api/app/apply-update`) to check `nhiteshbohra/expense_tracker` GitHub Releases and download/install updates across Windows, Linux, and Android.
- **Linux `.deb` Installer**: Added `deb` bundle target (`RupeeTrack-Linux-x64.deb`) alongside `.AppImage` so Ubuntu/Debian/Mint users get an automatic Application Menu shortcut with zero terminal dependency.
- Standalone Electron Desktop App wrapper (`electron/main.js`) and `electron-builder` targets (`build:win` -> `RupeeTrack-Windows-x64.exe`, `build:linux` -> `RupeeTrack-Linux-x64.AppImage`) so Windows and Linux launch in a native desktop window instead of a browser tab while keeping LAN/USB sync active on port `18473`.
- Comprehensive `README.md` with Desktop Web UI and Android app screenshots (`docs/screenshots/*.png`) and platform setup guides.
- Cross-platform GitHub Release workflow (`.github/workflows/release.yml`) with native Windows launcher (`scripts/windows/Launcher.cs` -> `Hermes-Expense-Tracker.exe`), Linux setup (`scripts/linux/install.sh`), and Android APK packaging.
- High-resolution Money Manager app logo across Android launcher densities (`mipmap-*`), PWA manifest (`icon-192.png`, `icon-512.png`, `favicon.png`), and desktop sidebar.
- Initial project structure and Hardcore Documentation System (`00_OVERVIEW` through `07_GOVERNANCE`).
- Redesigned mobile UI/UX modeled on Money Manager: 5-slot bottom navigation bar with center circular `+` FAB (`Transaction`, `Calendar`, `+`, `Statistic`, `Wallet`).
- New Calendar view (`#view-calendar`) with 7-column Sun–Sat daily income/expense grid and per-day transaction inspection.
- Daily-grouped Ledger transactions with `< Month >` navigator, 3-column summary strip, and collapsible filter bar.
- Wallet Hub hero balance card with hide/show eye toggle and quick-jump cards for Budgets/Goals, Debts/Recurring, Sync/Backups, and CSV.
- Full-screen native-style Transaction entry sheet on mobile with top `SAVE` button and collapsible calculator keypad.
- Unified **Settings** page (`Preferences`, `This Device` with `Find Nearby` / `Scan QR` / `Show QR`, `Paired Devices`, `Encrypted Backups`, and `Sync Sessions Log`) reachable via a single Settings gear icon in the mobile topbar.
- ECDH `P-256` `ephemeral_public_key` generation in `localStore.js` `joinRemotePairing` and `127.0.0.1:3000` USB `adb reverse` fallback in `discoverNearby`, verified live between `hitsh-LOQ-15ARP9` and `Android-Phone` (`android-cdbc4d5c`).
- Full standalone Android APK parity in `localStore.js` & `api.js` for device identity, pairing (`discoverNearby`, `pairWithNearbyHost`, `joinRemotePairing`, `createPairing`, `syncPeer`), conflicts, and backups, plus `android:usesCleartextTraffic="true"` for LAN Wi-Fi sync.
- Transaction Ledger pagination (`#btn-load-more-txns`), local bundled offline `Chart.js` + `qrcode-generator` + `jsQR` (zero external CDN scripts), retained failed-sync recovery queue (`mm_failed_queue`), per-peer discovery sync lock, and accessible pinch-to-zoom viewport.
- Dedicated Reference-style **Select Category** sheet (`#modal-pick-category`) inside Expense/Income transaction entry with `Expense | Income` tabs, live search, indented subcategories, and a 1-tap `⚙ Manage` shortcut to add, edit/rename, delete, or nest subcategories without leaving the transaction flow.
- Full Quick Log Presets CRUD (`PUT /api/templates/:id`, `updateTemplate` in `api.js`/`localStore.js`, and `#modal-manage-presets` + Edit/Delete support in `#modal-template`).
- **base.apk UI & Feature Parity Suite (Items A–G):** Category & Wallet icon gallery (`ICON_GALLERY`), Transaction Entry extras (Wallet Picker sheet, Transfer Fee, Notes, Receipt Photo attachment, Recurring toggle), Transaction Details sheet (`#modal-txn-detail` with Edit/Duplicate/Delete), Wallet Detail + Adjust Balance (`POST /api/wallets/:id/adjust`) + Archive/Restore Wallet, Daily Budget allowance + drill-down, Ongoing/Reached Goal tabs, All/Borrowed/Lent Debt tabs, Weekly Statistics breakdown tab, Passcode PIN lock, and Multi-Currency formatting.

### Changed
- Migrated desktop wrapper from Electron (~110–127 MB) to **Tauri v2** (`src-tauri/`) with a single-file `esbuild` backend bundle (`server.cjs`) to shrink Windows `.exe` and Linux `.AppImage` builds to ~8–15 MB.
- Optimized Windows (`RupeeTrack-Windows-x64.zip`) and Linux (`RupeeTrack-Linux-x64.tar.gz`) release packages from ~42–51 MB down to ~1–2 MB by shipping only `express`, `cors`, and `dotenv` (removing unused Capacitor/Node binary bloat) and auto-using/fetching Node `>= 22` on first run.
- Renamed project from **Hermes** (`hermes-expense-tracker`) to **RupeeTrack** (`rupeetrack`) across `package.json`, `package-lock.json`, `scripts/build-apk.sh` (`RupeeTrack.apk`), `scripts/linux/install.sh` (`rupeetrack`), `.github/workflows/release.yml` (`RupeeTrack-Windows-x64.zip`, `RupeeTrack-Linux-x64.tar.gz`, `RupeeTrack.apk`), `README.md`, and `docs/`.
- Aligned UI controls and spacing: standardized `#field-txn-recurring` to match the `[Label | Control]` sequence in `#modal-txn`, prevented `.txn-badge` / timestamp wrapping in Ledger rows, widened `#filter-cat` in `.filter-bar` to prevent label truncation, and added a 2-column button grid for `.device-actions-drawer` on mobile.
- Unified Desktop Web UI topbar Theme button (`#btn-theme-toggle`) to open the same Theme option picker (`#btn-settings-theme`) and persist `mm_theme` consistently across Web UI and Android APK.
- Removed all remaining success/status confirmation toast pop-ups (`Synced (0 pulled, 0 pushed)`, pairing, backup, CSV import, rename, revoke, offline queue) across both Web UI and Android app; only error/validation alerts remain.
- Placed `SYNC & DEVICES` (`This Device` and `Paired Devices`) at the top of `Settings & Sync` (`#view-devices`) so paired devices are immediately visible without scrolling in the Web UI, and bumped `sw.js` cache to `mm-cache-v4`.
- Removed the `Photo` file-upload row (`#txn-receipt-input`) from the transaction entry modal (`#modal-txn`).
- Removed the `Keypad` toggle button from `#modal-txn` and auto-focused `#calc-input` (`inputmode="decimal"`) on modal open so Android launches the native phone keyboard directly.
- Removed routine in-app success toast notifications on every save/edit/delete/toggle/quick-log action in `modals.js` and `app.js` (keeping error/warning and explicit sync/backup/import notifications).
- Changed default server & discovery/sync port from `3000` to `18473` across `server.js`, pairing/sync services, `localStore.js`, `app.js`, and documentation to avoid conflicts with common dev servers.
- Redesigned **Paired Devices** in Settings into clean expandable accordion rows showing only device name & pairing platform until tapped to reveal **Sync Now**, **Rename**, **Pause/Resume Sync**, **Disconnect / Revoke**, and **Remove**.
- Removed the duplicate WebView `#app-launch-splash` and old Capacitor `splash.png` assets so Android cold-start shows a single Money Manager splash icon (`@mipmap/ic_launcher_round`) and opens straight into the app.
- Redesigned **Paired Devices** & **This Device** in Settings using clean `.settings-list` rows with status pills, `Sync`, and `⋯` Manage sheet (`#modal-option-picker`), and converted **Theme**, **Hide Balances**, and **Startup Screen** into explicit option-picker modals instead of silent toggles.
- Redesigned **Expense / Income / Transfer** (`#modal-txn`) into a `base.apk`-style compact row-list (`txn-form-list`), moved Quick Log Presets exclusively to **Transactions**, and added a 15-second offline circuit breaker (`resetRemoteCircuitBreaker`) in `api.js` for instant `<5ms` APK responsiveness when offline.
- Removed `http://localhost:3000` from the `server.js` startup banner so only the LAN network URL (`http://<LAN-IP>:3000`) is displayed.
- Reduced seeded default Quick Log Presets to 2 (`Chai / Tea` and `Metro / Taxi`) in `constants.js` and `localStore.js`.
- Refined dark & light color palettes (`#0f1115` / `#171a21` slate-charcoal dark surfaces, softer `#34d399` emerald & `#fb7185` coral-rose semantic colors, and subtle `--hero-gradient` on balance hero cards).
- Switched mobile wallets to a compact 2-column grid, Net Balance to a 2+1 hero stats grid, and topbar Theme toggle to a compact Sun/Moon icon button.
- Updated `scripts/build-apk.sh` to output the compiled APK directly to `Hermes-Expense-Tracker.apk` at the project root.

### Deprecated
- None.

### Removed
- Removed dead DOM/CSS/export references (`#quick-chips-container`, `#btn-manage-tpl`, `#btn-manage-presets`, unused `.calc-container` rule, and unused `getFailedSyncQueue` export), and deduplicated peer disconnect cleanup into `notifyPeerRevokeAndCleanup()` in `localStore.js`.

### Fixed
- Added Android 12+ `Theme.SplashScreen` launcher icon & background (`styles.xml`), in-app launch splash (`#app-launch-splash`), `sheetSlideUp` modal animations, and `base.apk`-aligned semantic accent/expense color tokens (`#3b92ff` / `#f73242`).
- Fixed `openOptionPicker` scoping in `app.js` (moved to module scope) so the Paired Devices `⋯` action menu (`Rename`, `Pause/Resume`, `Disconnect/Revoke`, `Remove`) opens cleanly.
- Fixed slow app launch on Android by adding a `2000ms` `AbortController` timeout in `rawFetch`, instant cached-snapshot boot in `app.js` (hiding `#app-launch-splash` immediately without waiting for network), and `defer` on vendor scripts.
- Fixed Android hardware/gesture Back button in `MainActivity.java` (`OnBackPressedCallback` + `window.__handleAndroidBack`) so pressing Back closes open modals or returns to Statistic instead of exiting the app.
- Added Quick Log Presets (`#txn-quick-chips-container`, `⚙ Manage`, `+ Add Preset`) inside the **Transactions** view (`#view-transactions`) alongside Dashboard so users can 1-tap log presets directly while viewing transactions.
- Fixed Android APK device/pairing/sync routing in `api.js` so `isCapacitorStandalone()` always executes device identity, pairing, and `syncPeer` on `localStore` instead of proxying to the Laptop (`mm_server_url`) and self-looping syncs.
- Fixed `localStore.joinRemotePairing` (`host: null, port: null`), `deleteDevice`/`revokeDevice` (`mm_server_url` cleanup + server revoke notification), `syncPeer` (automatic LAN/USB `127.0.0.1:3000` health fallback, wallet/category mirror, `client-ack`), and expanded `discoverNearby` subnet prefixes.
- Scoped transaction type `.segment-btn` toggling to `#modal-txn` and filtered `#txn-category` strictly by active transaction type (`Expense` vs `Income`) so Income entries no longer default to Expense categories.

### Security
- None.
