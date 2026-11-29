# API Specification & Contracts

## 1. General Standards
- **Base URL:** `http://localhost:PORT/api/v1`
- **Content-Type:** `application/json`
- **Authentication:** Bearer Token via `Authorization: Bearer <token>`
- **Standard Error Response:**
```json
{
  "error": {
    "code": "BAD_REQUEST",
    "message": "Human readable explanation",
    "details": []
  }
}
```

## 2. Endpoints Inventory

### Health Check
- **Endpoint:** `GET /health`
- **Auth Required:** No
- **Response (200 OK):**
```json
{
  "status": "healthy",
  "timestamp": "2026-11-28"
}
```

### [Add Resource Name Here]
- **Endpoint:** `GET /api/v1/resources`
- **Description:** Retrieve paginated list of resources.
- **Query Parameters:**
  - `page` (optional, default: 1)
  - `limit` (optional, default: 20)
- **Response (200 OK):**
```json
{
  "items": [],
  "total": 0,
  "page": 1
}
```

### Quick Log Presets (`/api/templates`)
- `GET /api/templates` — List all quick log presets ordered by `id ASC`.
- `POST /api/templates` — Create a new quick log preset (`name`, `type`, `category`, `amount`, `wallet`, `memo`).
- `PUT /api/templates/:id` — Update an existing quick log preset's `name`, `type`, `category`, `amount`, `wallet`, and `memo`.
- `DELETE /api/templates/:id` — Delete a quick log preset by ID.

### Wallets & Transactions Extensions
- `POST /api/wallets/:id/adjust` — Adjust wallet current balance to `target_balance` by logging an automatic balance adjustment transaction.
- `PUT /api/wallets/:id` — Supports `name`, `color`, `icon`, `initial_balance`, `exclude_from_total`, and `archived`.
- `POST/PUT /api/transactions` — Supports `notes`, `fee` (Transfer fee), and `receipt_image` (optional image data URL).
- `POST /api/sync/client-ack` — Records client-initiated mobile sync completion (`device_id`, `pulled`, `pushed`) in `devices.last_sync_at` and `sync_sessions`.

### In-App Auto-Updater (`/api/app`)
- `GET /api/app/update-check` — Checks latest GitHub Release (`nhiteshbohra/expense_tracker`), compares semver against `package.json` version, and returns `{ currentVersion, latestVersion, updateAvailable, releaseUrl, assetName, downloadUrl, platform }`.
- `POST /api/app/apply-update` — Validates GitHub release download URL (`{ downloadUrl, assetName }`), downloads the platform package (`.deb`, `.AppImage`, or `.exe`), launches the automated install & relaunch sequence (`pkexec apt-get install` / atomic AppImage swap / silent NSIS `/S`), schedules graceful app exit, and returns `{ status: 'installing_and_restarting', platform, format, path }`.

### v1.1.0 Productivity, Insights & Automation Endpoints
- `POST /api/transactions/split` — Atomically logs the user's Expense (`my_share`) and creates a `Lent` Debt record for the remaining share (`total_amount - my_share`) under `split.person`.
- `POST /api/transactions/bulk` — Executes atomic bulk actions (`delete`, `category`, `tag`) across an array of transaction `ids`.
- `GET /api/transactions?tag=<name>` & `GET /api/summary?from=&to=&tag=` — Supports tag-based filtering and returns rich `insights` (MoM spend delta, daily burn rate, projected month-end spend, savings rate, top movers, 6-month `netWorthTrend`) and `upcomingBills`.
- `GET /api/recurring/upcoming?days=3` — Returns active recurring bills due within the next `days` days (including overdue bills).
- `POST /api/recurring/process-due` — Idempotently auto-posts all due active recurring schedules where `auto_post = 1`.
- `POST/PUT /api/wallets` — Supports optional credit card fields (`credit_limit`, `billing_day`, `due_day`).
- `PUT /api/settings` — Supports `auto_backup_dir` to direct encrypted `.mmbak` backups to a custom local/Syncthing/Drive folder.

### Yearly Books, Rollover & Archives (`/api/years`)
- `GET /api/years?mode=calendar|fy` — Lists active and closed Calendar (`YYYY`) or Financial (`FY YYYY-YY`) years with independent Income, Expense, Net Savings, and transaction counts.
- `GET /api/years/:periodKey/transactions?mode=calendar|fy` — Returns transactions for an active or archived year.
- `GET /api/years/:periodKey/export/csv?mode=calendar|fy` — Downloads an RFC-4180 CSV export for any active or archived year.
- `POST /api/years/:periodKey/backup` — Creates an encrypted `.mmbak` backup and `.csv` archive for that year under `<backupDir>/yearly/<periodKey>/`.
- `POST /api/years/:periodKey/close` — Automatically saves full `.mmbak` + `.csv` archives, moves that year's transactions into `archived_transactions`, carries forward exact wallet closing balances into `wallets.initial_balance`, and resets active Income/Expense calculations for the new year.
- `POST /api/years/:periodKey/restore` — Atomically restores a closed year's archived transactions back into active transactions and reverses opening balance adjustments.

### Nearby LAN Discovery & 1-Click Pairing (`v1.2.2`)
- `GET /api/devices/self` — Returns local device identity plus active non-virtual `lan_ips` (`string[]`) and listening `port` (`number`).
- `GET /api/devices/nearby` (optional `?quick=1`) — Sends an active UDP multicast + subnet broadcast `discover` probe on port `41234`, runs a parallel `/24` LAN HTTP scan on port `18473`, merges unpaired and paired devices (including Android UDP beacons), and returns `{ ok, local_ips, port, peers }`.
- `POST /api/pairing/pair-nearby` — Accepts `{ host, port }` and executes full mutual ECDH pairing (`create` → `join` → `approve` → `completeScannerPairing`) with a discovered RupeeTrack Desktop host on the LAN.

### Mutual-Approval Deferred-Key Pairing (`v1.2.6` — Port `18473` Everywhere)
Every device (Desktop and Android APK via embedded Java `ServerSocket`) keeps port `18473` listening on the LAN and discovers peers by scanning port `18473` + UDP beacons (`41234`). No QR routes or camera permissions are exposed in the UI; encryption keys are exchanged **only** after both sides explicitly tap **Allow & Share Key**:
- `POST /api/pairing/initiate` — Sends a lightweight identity-only alert (`{ device_id, device_name, platform, fingerprint, host, port }`, ZERO encryption keys) to `http://<peerHost>:<peerPort>/api/pairing/request`, returning `{ mode, status: 'Pending', session_id, verification_code, expires_at }`.
- `POST /api/pairing/request` — Stores a 2-minute pending incoming alert (`local_approved = 0`, `remote_approved = 0`, zero keys generated yet) and broadcasts SSE `pairing_request` so the receiving device displays its **Allow & Share Key / Deny** popup.
- `GET /api/pairing/pending` — Lists active pending incoming pairing requests awaiting local decision.
- `POST /api/pairing/request/:sessionId/decision` — Records a side's decision (`{ role: 'responder' | 'initiator', approved: boolean, ... }`). On Responder Allow, generates responder ECDH `P-256` ephemeral keypair in DB; on Deny by either side, wipes the session (`Rejected`), broadcasts `pairing_rejected`, and shares **zero** encryption keys. When both `initiator_approved` and `responder_approved` are `1`, transitions session status to `Approved`.
- `POST /api/pairing/request/:sessionId/exchange` — Called by the Initiator only once both devices have allowed (`Approved`). Exchanges ECDH `P-256` public keys, derives identical HKDF-SHA256 `shared_secret` on both sides, saves both peers as `Paired`, and broadcasts `pairing_completed`.
- `GET /api/pairing/request/:sessionId/status` — Returns session status (`Pending`, `Approved`, `Completed`, `Rejected`, `Expired`), `{ responder_approved, initiator_approved }`, and returns responder's ephemeral public key **only** once status is `'Approved'`.
- `POST /api/pairing/outgoing/:sessionId/decision` — Initiator sends `{ approved: true | false }` for an outgoing pairing alert. Rejecting notifies the responder (`role=initiator, approved=false`) and discards the session with zero keys shared; approving immediately triggers key exchange if responder already allowed.
- `GET /api/pairing/outgoing/:sessionId/poll` — Polls an outgoing pairing session for responder approval / rejection and triggers ECDH key exchange once both sides have allowed (`Approved`).
