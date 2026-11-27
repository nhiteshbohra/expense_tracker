# User Guide

## 1. Starting the App
```bash
npm install
npm start
```
The server starts on port `3000` (binds to `0.0.0.0`) and automatically seeds your SQLite database on first launch.

### Accessing on PC & Phone
- **PC**: Open `http://localhost:3000` in Chrome/Edge/Brave. Click the **Install** icon in the address bar to run it as a standalone desktop app.
- **Phone (Same Wi-Fi)**: Open `http://<your-pc-ip>:3000` (printed in the terminal on startup) and tap **Add to Home Screen** to install as a full-screen mobile PWA.
- **Offline & Local Peer Sync**: Each device works independently offline. Pair devices once under **Devices & Sync**; whenever paired devices are on the same local Wi-Fi, they discover each other and synchronize automatically.

---

## 2. Using the 12 Features

1. **Quick Transaction Logging & In-App Calculator**:
   - Tap **+** (mobile) or **New Entry** (desktop).
   - Select **Expense**, **Income**, or **Transfer**.
   - Use the built-in arithmetic keypad (`+`, `-`, `*`, `/`, `=`, `C`, `⌫`) to compute totals inline (e.g. `120+45`) before saving.
2. **Wallets & Accounts**:
   - Track live balances across `UPI`, `Cash`, `Bank Account`, `Card`, or create custom wallets in **Wallets & Transfers**.
3. **Wallet-to-Wallet Transfers**:
   - Click **Transfer Funds** to move money between wallets (e.g. `UPI` $\rightarrow$ `Cash`) without inflating income/expense totals.
4. **Analytics & Charts**:
   - View the **Spending by Category** doughnut chart and **Monthly Cashflow** bar chart on the **Dashboard**.
5. **History & Live Search**:
   - Switch to **Transactions** to search memos/categories in real time or filter by type, wallet, category, and date range (`from`/`to`).
6. **CSV Import & Export**:
   - Use **Export CSV** in the top bar to download a Money Manager–compatible CSV.
   - Use **Import CSV** to batch-import `.csv` exports.
7. **Monthly Category Budgets**:
   - Set monthly limits per category (or `Overall`) under **Budgets & Goals** and monitor progress bars.
8. **Recurring Transactions**:
   - Schedule daily, weekly, monthly, or yearly bills under **Debts & Recurring**, and tap **Execute Now** to log and advance the next due date.
9. **Debts & Loans Tracker**:
   - Track money **Lent** or **Borrowed**, due dates, and log partial or full repayments until **Settled**.
10. **Savings Goals**:
    - Create visual savings targets with optional Unsplash cover images and tap **+ Add Savings** to record progress.
11. **1-Tap Quick Presets**:
    - Tap any chip in the **Quick 1-Tap Log** bar (e.g. *Chai / Tea ₹20*) to immediately record frequent expenses, or click **+ Add Preset** to create new ones.
12. **Real-Time Multi-Device Sync**:
    - Connected devices receive live updates automatically via SSE (`Live Synced` badge).
