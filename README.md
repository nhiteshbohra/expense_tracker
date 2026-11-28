# Money Manager — Hermes Expense Tracker

A fast, offline-first, cross-platform personal finance & expense tracker for **Windows**, **Linux**, and **Android** with zero-cost peer-to-peer Wi-Fi/USB sync.

---

## Key Features

- **Fast Expense, Income & Transfer Entry**: Clean row-list entry form with direct numeric keyboard launch, categories & subcategories, wallet picker, transfer fees, notes, and recurring schedules.
- **Quick Log Presets**: 1-tap preset chips (`Chai / Tea`, `Canteen Meal`, `Metro / Taxi`, plus custom presets) right in the **Transactions** tab.
- **Wallets & Accounts**: Track multiple wallets (`UPI`, `Cash`, `Bank Account`, `Card`, custom wallets) with live balances, balance adjustment, and archive/restore.
- **Analytics, Calendar & Ledger**: Monthly/overall/weekly spending breakdown charts, 7-column Sun–Sat calendar view, and searchable/filterable daily transaction ledger.
- **Budgets, Goals & Debts**: Monthly category & overall budgets, savings goals (`Ongoing` / `Reached`), and borrowed/lent debt tracking.
- **Peer-to-Peer LAN & USB Sync**: Pair your Android phone and PC over Wi-Fi (`Find Nearby` or `Scan QR`) or USB (`adb reverse`) on port `18473` with ECDH `P-256` pairing, conflict resolution, and expandable device controls (`Sync Now`, `Rename`, `Pause Sync`, `Disconnect / Revoke`, `Remove`).
- **Backups & Privacy**: AES-256-GCM encrypted backups (`.mmbak`), Money Manager RFC-4180 CSV import/export, 4-digit Passcode lock, Light/Dark themes, and multi-currency support.

---

## Screenshots

### Desktop Web UI
| Overview & Analytics | Settings & Paired Devices |
| :---: | :---: |
| ![Desktop Overview](docs/screenshots/desktop-overview.png) | ![Desktop Settings & Paired Devices](docs/screenshots/desktop-settings-devices.png) |

### Android App
| Statistic Home | Transactions & Quick Presets | Expense Entry | Paired Devices |
| :---: | :---: | :---: | :---: |
| ![Mobile Statistic](docs/screenshots/mobile-statistic.png) | ![Mobile Transactions](docs/screenshots/mobile-transactions.png) | ![Mobile Expense Entry](docs/screenshots/mobile-expense-entry.png) | ![Mobile Paired Devices](docs/screenshots/mobile-paired-devices.png) |

---

## Download & Install

Grab the latest installers and binaries from the [**GitHub Releases**](https://github.com/nhiteshbohra/expense-tracker/releases) page:

### 1. Windows (`.exe`)
1. Download `Hermes-Expense-Tracker-Windows-x64.zip` from Releases and extract it.
2. Double-click **`Hermes-Expense-Tracker.exe`** — it starts the local server on port `18473` (no Node.js installation required) and opens the Web UI in your browser.

### 2. Linux Setup
1. Download `Hermes-Expense-Tracker-Linux-x64.tar.gz` from Releases.
2. Extract and run the installer:
   ```bash
   tar -xzf Hermes-Expense-Tracker-Linux-x64.tar.gz
   cd Hermes-Expense-Tracker-Linux-x64
   ./install.sh
   ```
3. Launch **`hermes-expense-tracker`** from your terminal or application menu.

### 3. Android (`.apk`)
1. Download **`Hermes-Expense-Tracker.apk`** from Releases onto your Android phone and install it (or install via USB: `adb install -r Hermes-Expense-Tracker.apk`).
2. Works standalone offline, and pairs with your PC over Wi-Fi or USB.

### 4. Run From Source
**Prerequisites:** Node.js `>= 22.5` (uses built-in `node:sqlite`) and `npm`.

```bash
git clone https://github.com/nhiteshbohra/expense-tracker.git
cd expense-tracker
npm install
npm start
```

The server prints your LAN access URL (e.g. `http://192.168.x.x:18473`).

---

## Syncing Android & PC

1. Make sure your PC and Android phone are on the **same Wi-Fi network** (or connected via USB with `adb reverse tcp:18473 tcp:18473`).
2. Open **Settings → This Device** on either device and tap **Find Nearby** (or **Show QR** / **Scan QR**).
3. Tap **Pair** — once paired, tap the device row under **Paired Devices** anytime to **Sync Now**, **Rename**, **Pause Sync**, **Disconnect / Revoke**, or **Remove**.

---

## Testing & Verification

```bash
npm run test:all
```

Runs the full 185-test suite covering unit models/services, multi-device sync convergence, and end-to-end HTTP API & frontend checks.
