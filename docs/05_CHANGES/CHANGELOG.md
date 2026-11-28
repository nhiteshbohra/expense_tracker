# Changelog
All notable changes to this project will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]
### Added
- Initial project structure and Hardcore Documentation System (`00_OVERVIEW` through `07_GOVERNANCE`).
- Redesigned mobile UI/UX modeled on Money Manager: 5-slot bottom navigation bar with center circular `+` FAB (`Transaction`, `Calendar`, `+`, `Statistic`, `Wallet`).
- New Calendar view (`#view-calendar`) with 7-column Sun–Sat daily income/expense grid and per-day transaction inspection.
- Daily-grouped Ledger transactions with `< Month >` navigator, 3-column summary strip, and collapsible filter bar.
- Wallet Hub hero balance card with hide/show eye toggle and quick-jump cards for Budgets/Goals, Debts/Recurring, Sync/Backups, and CSV.
- Full-screen native-style Transaction entry sheet on mobile with top `SAVE` button and collapsible calculator keypad.
- 1-tap `Devices & Sync` icon in mobile topbar (and clickable `Up to date` status pill) with **Find Nearby** Wi-Fi auto-discovery, **Scan QR**, and **Show QR**.
- Full standalone Android APK parity in `localStore.js` & `api.js` for device identity, pairing (`discoverNearby`, `pairWithNearbyHost`, `joinRemotePairing`, `createPairing`, `syncPeer`), conflicts, and backups, plus `android:usesCleartextTraffic="true"` for LAN Wi-Fi sync.
- Transaction Ledger pagination (`#btn-load-more-txns`), local bundled offline `Chart.js` + `qrcode-generator` + `jsQR` (zero external CDN scripts), retained failed-sync recovery queue (`mm_failed_queue`), per-peer discovery sync lock, and accessible pinch-to-zoom viewport.

### Changed
- Refined dark & light color palettes (`#0f1115` / `#171a21` slate-charcoal dark surfaces, softer `#34d399` emerald & `#fb7185` coral-rose semantic colors, and subtle `--hero-gradient` on balance hero cards).
- Switched mobile wallets to a compact 2-column grid, Net Balance to a 2+1 hero stats grid, and topbar Theme toggle to a compact Sun/Moon icon button.
- Updated `scripts/build-apk.sh` to output the compiled APK directly to `Hermes-Expense-Tracker.apk` at the project root.

### Deprecated
- None.

### Removed
- None.

### Fixed
- None.

### Security
- None.
