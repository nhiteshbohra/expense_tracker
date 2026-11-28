# Environment Variables Registry

Every environment variable utilized by this system MUST be declared in this registry.

| Variable Name | Required | Default | Sensitivity | Description |
| :--- | :--- | :--- | :--- | :--- |
| `PORT` | Optional | `18473` | Public | HTTP port the Express server binds to |
| `HOST` | Optional | `0.0.0.0` | Public | Network interface/host address the server binds to |
| `DB_PATH` | Optional | `./expenses.db` | Internal | File path to the SQLite database file |
| `CSV_PATH` | Optional | - | Internal | Optional path to a Money Manager CSV file for startup seeding |
| `ENABLE_DISCOVERY` | Optional | `true` | Public | Set to `'false'` to disable UDP LAN device discovery broadcasts |
| `ENABLE_AUTO_BACKUP` | Optional | `true` | Public | Set to `'false'` to disable scheduled automatic encrypted backups |
| `AUTO_BACKUP_PASSPHRASE` | Optional | `local-auto-backup-key` | Secret | Passphrase used to encrypt automatic AES-256-GCM local backups |
