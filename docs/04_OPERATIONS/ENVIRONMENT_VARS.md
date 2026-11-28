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
| `APPIMAGE` | Optional | - | Internal | Set automatically by Linux AppImage runtime; used by auto-updater for atomic in-place replacement |
| `RUPEETRACK_PARENT_PID` | Optional | - | Internal | Set by Tauri desktop host (`src-tauri/src/main.rs`) so the auto-updater cleanly exits the GUI window before installing |
| `RUPEETRACK_EXEC_PATH` | Optional | `/usr/bin/rupeetrack` | Internal | Set by Tauri desktop host (`src-tauri/src/main.rs`) to relaunch the exact binary after an update installs |
| `LOCALAPPDATA` | Optional | - | Internal | Windows standard environment variable used as fallback path to relaunch `RupeeTrack.exe` after silent NSIS install |
