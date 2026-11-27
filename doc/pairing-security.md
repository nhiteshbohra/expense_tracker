# Pairing, Security & Conflict Resolution Policy

## 1. QR-Based One-Time Pairing
1. **Invitation Generation (`POST /api/pairing/create`)**:
   - Generates a random `session_id`, expiring 256-bit `pairing_token` (5-minute TTL), and ephemeral ECDH (`X25519`) public key.
   - QR / pairing payload contains ONLY connection host/port, `session_id`, `pairing_token`, `device_id`, `device_name`, `platform`, `fingerprint`, and `ephemeral_public_key`. **Private keys are never placed in QR codes.**
2. **Join & Key Exchange (`POST /api/pairing/join`)**:
   - Scanning device verifies token expiry & single-use, performs `X25519` ECDH to derive a 256-bit `shared_secret`, and displays both device names and SHA-256 fingerprints.
3. **Mutual Approval (`POST /api/pairing/approve`)**:
   - Both sides must explicitly approve before the peer is promoted to `devices` (`status = 'Paired'`).
4. **Revocation (`POST /api/devices/:id/revoke`)**:
   - Marks `status = 'Revoked'` and clears `revoked_at`. All `/api/sync/*` endpoints reject revoked or unpaired devices with HTTP `401`/`403`.

## 2. Authenticated Local Communication
Every `/api/sync/*` request requires HMAC-SHA256 authentication headers using the pair's `shared_secret`:
- `X-Device-Id`: Sender device UUID
- `X-Timestamp`: Epoch ms (rejected if skew > 5 minutes)
- `X-Nonce`: Unique request nonce (replay protection)
- `X-Signature`: `HMAC-SHA256(shared_secret, method + path + timestamp + nonce + sha256(body))`

## 3. Conflict Detection & Resolution
- **Case A (Different entities)**: Auto-merged.
- **Case B (Same entity, disjoint `changed_fields`, causally concurrent)**: Field-level auto-merge.
- **Case C (Same entity, overlapping `changed_fields` with different values)**: Creates an `Open` record in `conflicts` preserving both `local_value` and `remote_value` for explicit user resolution.
- **Case D (Delete vs Edit)**: Creates an `Open` conflict record (`DELETE_VS_EDIT`) so neither edit nor deletion is silently lost.
- **Case E (Duplicate `operation_id`)**: Idempotently ignored.
- **Case F & G (Balances & Transfers)**: Balances are always derived deterministically from integer `amount_paise`; transfers are atomic single operations.
