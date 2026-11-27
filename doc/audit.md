# Phase 1: Repository & Environment Audit

## 1. Existing Stack & Entrypoints
- **Runtime**: Node.js `v26.13.1` (`node:sqlite`, `node:crypto`, `node:dgram`, `node:test`)
- **HTTP Server**: `server.js` -> `src/app.js` (Express `4.18.3` + `cors`)
- **Database**: Embedded SQLite (`expenses.db`) in WAL mode via `src/config/database.js`
- **Frontend**: Modular ES-module PWA in `public/` (`index.html`, `manifest.json`, `sw.js`, `public/assets/css/styles.css`, `public/assets/js/*`)
- **Existing Tests**: 23 unit tests (`tests/unit/*.test.js`) and 149 E2E tests (`tests/e2e/*.test.js`), all passing.

## 2. Host Toolchain Audit
- **Available**: `node`, `npm`, `python3`, `java`, `docker`.
- **Missing on host**:
  - `rustc` / `cargo` (required to compile Tauri 2 Windows `.exe` / `.msi` binaries)
  - `ANDROID_HOME` / Android SDK / `gradle` / `adb` (required to compile signed Android `.apk` binaries)
  - `makensis` / Windows cross-compilation toolchain

## 3. Gaps Identified Against Multi-Device Requirements
1. **Floating-Point Amounts**: `transactions.amount` and wallet/budget/debt/goal amounts were stored as `REAL`. Must add integer `amount_paise` (`INTEGER`) for deterministic, drift-free financial math.
2. **No Operation Log or Device Registry**: No `sync_operations`, `devices`, `pairing_sessions`, `sync_cursors`, or `conflicts` tables existed.
3. **No Peer-to-Peer Sync / Transitive Relay**: Only browser-to-server SSE existed; no device-to-device authenticated operation exchange.
4. **No QR Pairing or Cryptographic Auth**: No Ed25519 identity, ECDH key exchange, or HMAC request signing.
5. **No mDNS Discovery**: No local Wi-Fi `_expensetracker._tcp.local` peer discovery.
6. **No Encrypted Backups**: Only plain CSV export existed; no AES-256-GCM encrypted backup/restore.

## 4. Migration Strategy
- Preserve 100% of existing REST APIs (`/api/transactions`, `/api/wallets`, `/api/budgets`, `/api/goals`, `/api/debts`, `/api/recurring`, `/api/templates`, `/api/summary`, `/api/import/csv`, `/api/export/csv`) and all 172 existing tests.
- Add `uuid`, `amount_paise`, `origin_device_id`, `last_modified_device_id`, `revision`, `updated_at`, `deleted_at` columns to `transactions` via idempotent migration.
- Layer the operation log, pairing, discovery, conflict resolution, and encrypted backup subsystems cleanly into `src/services/`, `src/controllers/`, and `src/routes/`.
