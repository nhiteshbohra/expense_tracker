# Changelog
All notable changes to this project will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2026-11-30
### Added
- **Core Personal Finance Suite (Desktop Linux & Android)**:
  - Multi-account Overview with Net Balance / Income / Expenses KPI cards, savings insights, Wallets ribbon, date/year/tag filters, and interactive Category / Net Worth / Weekly trend charts.
  - Transaction Ledger with month switcher, summary totals, one-tap Quick Log presets, bulk edit/delete/tag actions, RFC-4180 Money Manager CSV import/export, and Yearly Books archive & rollover (`Close & Roll Over` preserving opening balances).
  - Upgraded Calendar workspace featuring full-height sticky Desktop Day Inspector, 3-column Day Summary (`Income`, `Expense`, `Day Net`), clickable quick month-jump picker, uniform week rows, transfer badges (`⇄`), and compact mobile indicators.
  - Budgets & Goals, Debts & Loans, Recurring Schedules with auto-post, Split Expense logging, encrypted `.mmbak` backup & restore, optional Passcode + Android Biometric unlock, and Dark/Light themes.
- **Zero-QR Wi-Fi Discovery, Two-Sided Encrypted Pairing & Automatic Sync (Port `18473`)**:
  - Active LAN & UDP multicast/broadcast (`41234`) + HTTP (`18473`) discovery across Linux Desktop and Android without QR scanning, strictly filtering self interfaces/loopback/overlapping `lan_ips` and hiding already-paired devices from **Find Nearby Devices**.
  - Strict two-sided mutual-approval ECDH P-256 + HKDF-SHA256 pairing with matching 6-digit verification code and **`Allow & Share Key` / `Deny`** confirmation on both devices.
  - Authenticated HMAC-SHA256 operation-log sync (`CREATE`/`UPDATE`/`DELETE`) triggered automatically when paired peers come online (UDP beacons/discovery/startup/app resume) and immediately after transactions are created, updated, or deleted.
- **Persistent Android Release Signing & In-App Self-Updater**:
  - Consistent Android release keystore signing (`versionCode` monotonically incremented) and Android 8+ package-install permission handling for seamless in-place updates on Android and Linux/Windows builds.
