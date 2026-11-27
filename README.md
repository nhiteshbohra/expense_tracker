# Money Manager — Cross-Platform Expense Tracker

A clean, minimalist personal finance manager designed for seamless use across **both PC and Phone** with instant real-time sync.

Re-engineered from **Money Manager (KTW Apps)** with stripped-down excess bloat, focused features, and an aesthetic UI using curated **Unsplash** imagery.

---

## Features (Curated to Your Exact Selection)

1. **Quick Transaction Logging**: Expense, Income, and Transfer modes with live amount calculator.
2. **Wallets & Accounts**: Real-time balance tracking across `UPI`, `Cash`, `Bank Account`, and `Card`.
3. **Wallet Transfers**: 1-click transfers between accounts (e.g. UPI $\rightarrow$ Cash ATM withdrawal).
4. **Analytics & Charts**: Category spending breakdown (interactive donut chart) and monthly cashflow trend.
5. **History & Live Search**: Instant filtering by memo/note, type, category, or wallet.
6. **CSV Import & Export**: Compatible with Money Manager CSV format. Pre-loaded with your **411 past transactions**.
7. **Monthly Category Budgets**: Set spending limits per category with visual progress bars.
8. **Recurring Transactions**: Track and auto-schedule recurring expenses (rent, subscriptions) with 1-tap execution.
9. **Debts & Loans Tracker**: Track money lent to friends or borrowed with repayment logging.
10. **Savings Goals**: Visual progress cards with Unsplash covers for financial targets.
11. **1-Tap Quick Presets**: Instant chips for frequent expenses (Chai, Canteen, Taxi, Petrol).
12. **In-App Calculator**: Embedded arithmetic keypad (`+`, `-`, `*`, `/`, `=`) inside the amount field.

---

## How to Run

### 1. Start the Server
```bash
npm start
```
The server will start on port `3000`.

---

## How to Access on PC & Phone

### 💻 On Your PC
Open your web browser and visit:
```
http://localhost:3000
```
> **Tip**: In Chrome / Edge / Brave, click the **"Install" icon** in the address bar to install it as a standalone desktop app!

### 📱 On Your Phone (Same Wi-Fi)
Open your phone's browser and go to your PC's local IP address (printed in the terminal when you start):
```
http://192.168.1.70:3000
```
> **Tip (Add to Home Screen)**: Tap the browser menu (⋮ on Android or Share on iOS) and tap **"Add to Home Screen"**. It will install with a native app icon and run full-screen without any browser address bar!

### 🌐 Access Anywhere in the World (Public Sync)
If you want to log expenses on your phone when you are outside (on mobile data):
```bash
npm run tunnel
```
This uses the pre-installed `cloudflared` to create a free, private HTTPS link (e.g. `https://random-words.trycloudflare.com`) that you can bookmark on your phone!

---

## Real-Time Synchronization
Any transaction you log on your phone while on the go instantly appears on your PC screen in real time using Server-Sent Events (SSE) with zero manual refreshing.
