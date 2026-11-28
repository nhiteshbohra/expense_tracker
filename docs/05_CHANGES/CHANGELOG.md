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

### Changed
- Updated color tokens to trust-blue primary accent (`#2563eb` light / `#3b82f6` dark) with `prefers-reduced-motion` and focus-visible accessibility support.
- Updated `scripts/build-apk.sh` to output the compiled APK directly to `Hermes-Expense-Tracker.apk` at the project root.

### Deprecated
- None.

### Removed
- None.

### Fixed
- None.

### Security
- None.
