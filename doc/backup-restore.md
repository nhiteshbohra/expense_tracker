# Backup & Recovery Guide

Synchronization is **not** a backup: if you delete a transaction and sync, that deletion propagates to all paired devices. Use encrypted backups to protect your full financial history.

## 1. Creating an Encrypted Backup
- **Via UI**: Open **Devices & Sync** → **Create Encrypted Backup**, enter a passphrase (minimum 4 characters), and click **Encrypt & Save Backup**.
- **Via API**: `POST /api/backups` with `{ "passphrase": "your-passphrase" }`.
- **Encryption**: AES-256-GCM authenticated encryption with PBKDF2-HMAC-SHA256 (100,000 iterations) and a SHA-256 dataset integrity checksum.
- **Storage**: Saved as `.mmbak` files in `backups/` (separate from `expenses.db`) and logged in `backup_history`.

## 2. Previewing & Verifying Integrity
Before restoring, preview any `.mmbak` file via `POST /api/backups/preview` with `{ "encrypted_data": "...", "passphrase": "..." }`. This decrypts in memory, verifies the SHA-256 checksum, and returns record counts without modifying your active database.

## 3. Restoring from Backup
Run `POST /api/backups/restore` with `{ "encrypted_data": "...", "passphrase": "..." }`. The restore executes inside an atomic `BEGIN IMMEDIATE ... COMMIT` SQLite transaction, rolling back cleanly if verification fails.
