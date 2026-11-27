# Synchronization Protocol Specification

## 1. Operation-Based Log (`sync_operations`)
Every state-mutating database action (`CREATE`, `UPDATE`, `DELETE`) atomically writes:
1. The entity mutation (e.g. `transactions`, `wallets`, `budgets`, etc.)
2. An immutable record in `sync_operations` inside the same SQLite transaction (`BEGIN ... COMMIT`).

### Operation Record Fields
- `operation_id` (UUID v4) — globally unique, never reused
- `entity_type` (`transaction`, `wallet`, `category`, `budget`, `debt`, `goal`, `recurring`, `template`)
- `entity_id` (entity `uuid`)
- `operation_type` (`CREATE`, `UPDATE`, `DELETE`)
- `origin_device_id` (UUID of originating device)
- `origin_sequence` (monotonically increasing integer per origin device)
- `schema_version` (`1`)
- `base_revision` (revision observed before mutation)
- `changed_fields` (JSON array of modified field names for field-level merging)
- `payload` (JSON snapshot of fields, with all monetary values in integer `amount_paise`)
- `created_at` (ISO-8601 UTC timestamp)
- `checksum` (SHA-256 hex digest of canonical operation fields)

## 2. Transitive Synchronization & Cursors
- Each device tracks `sync_cursors(peer_device_id, origin_device_id, last_sequence)`.
- When Peer A syncs with Peer B:
  1. **Handshake** (`POST /api/sync/handshake`): Exchange `device_id`, protocol version, and current per-origin vector summary (`{ origin_device_id: max_sequence }`).
  2. **Pull** (`POST /api/sync/pull`): Request missing operations for each `origin_device_id` where `origin_sequence > known_sequence` in bounded batches.
  3. **Validate & Apply**: Verify SHA-256 checksum, deduplicate by `operation_id`, run conflict detection, apply transactionally, and record `sync_receipts`.
  4. **Push** (`POST /api/sync/push`): Send operations Peer B is missing (including operations B's peers originated — enabling **transitive A → B → C propagation**).
  5. **Acknowledge** (`POST /api/sync/ack`): Update `sync_cursors` only after the receiving peer confirms commit.
